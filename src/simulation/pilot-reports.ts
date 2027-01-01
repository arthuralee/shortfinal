import type { Aircraft, Shift, ShiftEvent } from './types.ts';
import type { AircraftSnapshot } from './movement/snapshot.ts';
import type { createAirportGeometry } from '../airports/geometry.ts';
import type { createRunwayOccupancy } from './runway-operations/occupancy.ts';
import type { createTowerEvents } from './tower-events.ts';
import { flightSample } from '../flight-sample.ts';

export function explicitHold(p: Aircraft, runway: string) {
  if (p.arrival) p.pilotWait = { call: 'crossingReminder' };
  else if (runway === p.rwy) p.pilotWait = { call: 'readyAgain' };
}
const reminders = {
  readyAgain: { seconds: 95, cause: 'unanswered' },
  stillLined: { seconds: 90, cause: 'extended-lineup' },
  requestDeparture: { seconds: 32, cause: 'awaiting-departure' },
  requestGround: { seconds: 42, cause: 'awaiting-ground' },
  crossingReminder: { seconds: 42, cause: 'awaiting-crossing' },
};

function waitingFor(p: Aircraft) {
  switch (p.phase) {
    case 'holding':
      return 'readyAgain';
    case 'lined':
      return 'stillLined';
    case 'airborne':
      if (!p.arrival) return 'requestDeparture';
      break;
    case 'vacated':
      if (!p.nextCrossingRunway) return 'requestGround';
      break;
    case 'holdingCross':
      if (p.arrival && p.nextCrossingRunway) return 'crossingReminder';
  }
}

export function deferPilotReminder(s: Shift, p: Aircraft) {
  if (p.controller !== 'tower') return;
  const call = waitingFor(p);
  if (!call) return;
  if (p.pilotWait?.call !== call) {
    p.pilotWait = {
      call,
      at: s.t + reminders[call].seconds + flightSample(p.id, call) * 12,
    };
  }
  if (p.pilotWait.at !== undefined) p.pilotWait.at += 45;
}

export function createPilotReports(
  geometry: ReturnType<typeof createAirportGeometry>,
  occupies: ReturnType<typeof createRunwayOccupancy>['physicallyOccupies'],
  radioCue: ReturnType<typeof createTowerEvents>['radioCue'],
) {
  function followUp(s: Shift, p: Aircraft) {
    const call = waitingFor(p);
    if (!call) return;
    const { seconds, cause } = reminders[call];
    if (p.pilotWait?.call !== call) {
      p.pilotWait = { call, at: s.t + seconds + flightSample(p.id, call) * 12 };
      return;
    }
    // A missing deadline records either an explicit hold or a completed reminder.
    if (p.pilotWait.at === undefined || s.t < p.pilotWait.at) return;
    if (
      call !== 'stillLined' &&
      s.lastPilotCallAt !== undefined &&
      s.t - s.lastPilotCallAt < 5
    )
      return;
    delete p.pilotWait.at;
    radioCue(
      s,
      p,
      call,
      'request',
      cause,
      call === 'crossingReminder' ? p.nextCrossingRunway : p.rwy,
    );
  }

  function currentBlockage(p: Aircraft, event: ShiftEvent) {
    return (
      !p.taxiHeld &&
      !p.taxiwayHold &&
      !p.groundRequest &&
      !!p.blockedTaxi &&
      event.t === p.blockedTaxi.reportedAt &&
      event.rwy === p.rwy &&
      event.destination === p.blockedTaxi.via
    );
  }
  function currentGroundRequest(p: Aircraft, event: ShiftEvent) {
    if (p.controller !== 'ground') return false;
    if (event.radio === 'groundWeights' || event.radio === 'waitingWeights')
      return p.taxiReadyAt !== undefined;
    if (event.radio === 'groundWaiting')
      return (
        (!!p.taxiHeld || !!p.trafficSequence?.waitForPass?.junction) &&
        p.trafficSequence?.target === event.destination &&
        p.trafficSequence?.waitForPass?.reportedAt === event.t
      );
    if (event.radio === 'groundTaxiRequest' || event.radio === 'readyTaxi')
      return p.groundRequest === 'taxi' && p.taxiReadyAt === undefined;
    if (event.radio === 'groundBlockedTaxi') return currentBlockage(p, event);
    return (
      (p.groundRequest === 'tower' || p.groundRequest === 'crossing') &&
      (p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy) === event.rwy
    );
  }
  function currentReadiness(p: Aircraft, event: ShiftEvent) {
    switch (event.radio) {
      case 'stillTaxiing':
      case 'willReportReady':
        return p.controller === 'tower' && p.phase === 'taxiIn';
      case 'unableImmediateChecks':
      case 'needTime':
      case 'checksComplete':
        return (
          (p.phase === 'holding' ||
            (event.kind === 'reply' && p.phase === 'lined')) &&
          p.controller === 'tower' &&
          (p.readyAt !== undefined) === (event.radio !== 'checksComplete')
        );
    }
  }
  function currentPositionReport(p: Aircraft, event: ShiftEvent) {
    switch (event.radio) {
      case 'requestCrossing':
        return (
          p.controller === 'tower' &&
          p.phase === 'holdingCross' &&
          p.crossingRequest === event.rwy
        );
      case 'departureCheckIn':
        return !p.arrival && p.controller === 'tower' && p.phase === 'holding';
      case 'departureCrossingCheckIn':
        return (
          !p.arrival &&
          p.phase === 'holdingCross' &&
          p.crossingRequest === event.rwy &&
          p.holdShortRunway === event.rwy
        );
      case 'crossingReminder':
        return (
          p.controller === 'tower' &&
          waitingFor(p) === event.radio &&
          p.nextCrossingRunway === event.rwy
        );
    }
  }
  function current(s: Shift, event: ShiftEvent) {
    if (!event.id || !event.radio) return true;
    const p = s.planes[event.id];
    if (!p) return false;
    if (event.frequency === 'ground') return currentGroundRequest(p, event);
    const positionReport =
      currentReadiness(p, event) ?? currentPositionReport(p, event);
    if (positionReport !== undefined) return positionReport;
    switch (event.radio) {
      case 'runwayTraffic':
        return (
          p.phase === 'final' &&
          Object.values(s.planes).some(
            (other) => other.id !== p.id && occupies(other, p.rwy),
          )
        );
      case 'missedExit':
        return p.phase === 'rolling';
      case 'confirmLand':
      case 'visual':
        return p.phase === 'final' && p.clear !== 'land';
      default:
        return (
          !Object.hasOwn(reminders, event.radio) ||
          (p.controller === 'tower' && waitingFor(p) === event.radio)
        );
    }
  }

  function checkReadiness(s: Shift, p: Aircraft) {
    if (p.readyAt === undefined && !(p.willCallReady && p.phase === 'holding'))
      return false;
    if (p.readyAt !== undefined && s.t < p.readyAt) return true;
    delete p.readyAt;
    const promised = p.willCallReady;
    delete p.willCallReady;
    if (
      promised &&
      s.recording.activated &&
      p.controller === 'tower' &&
      p.phase === 'holding'
    )
      radioCue(s, p, 'checksComplete', 'request', 'checks-complete');
    return true;
  }
  function observe(
    s: Shift,
    p: Aircraft,
    before: AircraftSnapshot,
    traffic: readonly AircraftSnapshot[],
  ) {
    if (checkReadiness(s, p)) return;
    if (!s.recording.activated || p.controller !== 'tower') return;
    if (p.phase === 'final' && p.clear === 'land' && !p.trafficReported) {
      const remaining = p.motion.x - geometry.lane(p.rwy).threshold;
      if (
        remaining > 0 &&
        remaining <= p.spd * 15 &&
        traffic.some((other) => other.id !== p.id && occupies(other, p.rwy))
      ) {
        p.trafficReported = true;
        radioCue(s, p, 'runwayTraffic', 'request', 'traffic-on-runway');
      }
    } else if (
      before.phase === 'rolling' &&
      p.arrival &&
      before.requestedExit &&
      !p.requestedExit &&
      p.phase !== 'runwaystop'
    ) {
      radioCue(s, p, 'missedExit', 'request', 'missed-exit');
    } else followUp(s, p);
  }
  return { observe, current };
}
