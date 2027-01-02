import { creditMovement } from '../evaluation.ts';
import { explicitHold } from '../pilot-reports.ts';
import { surfacePaceSpeed } from '../movement/pace.ts';
import { exitTaxiSpeed, finishDepartureTaxi, finishPushback } from '../crew.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { createTraffic } from './traffic.ts';
import type { createGroundSpacing } from './spacing.ts';
import { onGround } from './spacing.ts';
import { taxiwayHoldDistance } from './taxi-amendments.ts';
import {
  onExitTaxiway,
  type createRunwayExits,
} from '../runway-operations/exits.ts';
import {
  advanceAircraft,
  PARKING_SPEED,
  PUSHBACK_SPEED,
} from '../movement/aircraft-dynamics.ts';

type ResumeSurfacePlan = (shift: Shift, aircraft: Aircraft) => void;

export function shouldReportHold(p: Aircraft, runway: string) {
  const alreadyReadBack = p.acknowledgedHold === runway;
  delete p.acknowledgedHold;
  return !alreadyReadBack;
}

export function createGroundManeuvers(
  geometry: ReturnType<typeof createAirportGeometry>,
  traffic: Pick<
    ReturnType<typeof createTraffic>,
    'continueGroundTaxi' | 'groundDepartures'
  >,
  exits: Pick<
    ReturnType<typeof createRunwayExits>,
    'arrivalLeg' | 'crossingBlocked'
  >,
  spacing: ReturnType<typeof createGroundSpacing>,
  events: Pick<
    ReturnType<typeof createTowerEvents>,
    'info' | 'radioCue' | 'departureHandoff'
  >,
) {
  const { lane, localToWorld, onRunway, protectedArea } = geometry;
  const { continueGroundTaxi, groundDepartures } = traffic;
  const { arrivalLeg } = exits;
  const { surfaceStopDistance, clearOfApronTraffic, pushbackBlocked } = spacing;
  const { info, radioCue } = events;
  function requestArrivalCrossing(s: Shift, p: Aircraft, runway: string) {
    p.crossingRequest = p.holdShortRunway = runway;
    p.controller = 'tower';
    delete p.groundHandoff;
    delete p.towerReturnAt;
    delete p.pilotWait;
    radioCue(s, p, 'requestCrossing', 'request', 'ground-return', runway);
  }

  function waitAtArrivalCrossing(
    s: Shift,
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    if (
      p.arrival &&
      !p.manualGround &&
      p.nextCrossingRunway &&
      p.controller === 'ground' &&
      p.towerReturnAt !== undefined &&
      s.t >= p.towerReturnAt &&
      clearOfApronTraffic(p, planes) &&
      !exits.crossingBlocked(p, planes)
    )
      requestArrivalCrossing(s, p, p.nextCrossingRunway);
  }

  function finishTaxiLeg(
    s: Shift,
    p: Aircraft,
    resumeSurfacePlan: ResumeSurfacePlan,
  ) {
    delete p.keepTaxiSpeed;
    const next = (p.groundLeg ?? -1) + 1;
    if (!continueGroundTaxi(p, next)) {
      finishDepartureTaxi(s, p);
      delete p.trafficSequence;
      delete p.groundLeg;
      if (p.manualGround) {
        if (p.controller === 'tower') return; // Already monitoring from a named junction.
        p.controller = 'ground';
        p.groundRequest = 'tower';
      } else {
        p.controller = 'tower';
        if (shouldReportHold(p, p.rwy)) events.departureHandoff(s, p);
      }
    } else {
      const target = groundDepartures.get(p.id, p.taxiRoute)?.legs[next].runway;
      if (target) {
        p.holdShortRunway = target;
        delete p.trafficSequence;
        if (p.manualGround) p.groundRequest = 'crossing';
        else {
          p.crossingRequest = target;
          resumeSurfacePlan(s, p);
          if (p.holdShortRunway && shouldReportHold(p, target))
            radioCue(
              s,
              p,
              'departureCrossingCheckIn',
              'request',
              'departure-crossing',
              target,
            );
        }
      }
    }
  }

  function finishCrossing(
    s: Shift,
    p: Aircraft,
    resumeSurfacePlan: ResumeSurfacePlan,
  ) {
    delete p.expediteCrossing;
    if (p.groundLeg !== undefined) {
      info(s, 'Runway ' + p.crossingRunway + ' crossed and clear.', p.id);
      delete p.crossingRunway;
      if (p.manualGround && p.controller === 'tower') {
        p.phase = 'vacated';
        resumeSurfacePlan(s, p);
      } else continueGroundTaxi(p, p.groundLeg + 1);
      return;
    }
    p.phase = 'vacated';
    p.crossedRunway = p.crossingRunway;
    info(s, 'Runway ' + p.crossedRunway + ' crossed and clear.', p.id);
    delete p.crossingRunway;
    const leg = arrivalLeg(p);
    if (!leg) throw new Error('Missing arrival crossing for ' + p.id);
    p.motion.route = [...leg.after];
    p.arrivalCrossingIndex = (p.arrivalCrossingIndex ?? 0) + 1;
    p.nextCrossingRunway = arrivalLeg(p)?.runway;
    if (p.manualGround && p.controller === 'ground') {
      if (!p.nextCrossingRunway) p.groundRequest = 'taxi';
      return;
    }
    resumeSurfacePlan(s, p);
  }

  function advanceArrival(s: Shift, p: Aircraft) {
    if (p.phase !== 'taxi' || p.nextCrossingRunway || p.groundRequest) return;
    const remaining = p.motion.route.length;
    if (
      p.arrivalTaxi &&
      remaining === p.arrivalTaxi.parking &&
      p.controller === 'ground'
    ) {
      p.controller = 'ramp';
      delete p.keepTaxiSpeed;
      delete p.trafficSequence;
      info(s, 'Ground transferred aircraft to Ramp for parking.', p.id);
    }
    if (remaining) return;
    p.phase = 'parked';
    delete p.keepTaxiSpeed;
    delete p.trafficSequence;
    creditMovement(s, 'arrivals');
    info(
      s,
      p.arrivalStand
        ? 'Aircraft parked at its assigned stand.'
        : 'Aircraft reached the apron.',
      p.id,
    );
  }

  function finishExitTaxi(
    s: Shift,
    p: Aircraft,
    routeDone: boolean,
    resumeSurfacePlan: ResumeSurfacePlan,
  ) {
    if (
      p.phase === 'exiting' &&
      !onRunway(
        protectedArea(p.rwy),
        localToWorld(lane(p.rwy), [p.motion.x, p.motion.z]),
      )
    ) {
      p.phase = 'vacated';
      delete p.expediteVacating;
      info(
        s,
        'Runway ' +
          p.rwy +
          ' vacated' +
          (p.exitName ? ' via taxiway ' + p.exitName : '') +
          '.',
        p.id,
      );
      resumeSurfacePlan(s, p);
    }
    if (
      ['vacated', 'taxi'].includes(p.phase) &&
      p.nextCrossingRunway &&
      routeDone
    ) {
      p.phase = 'holdingCross';
      delete p.keepTaxiSpeed;
      delete p.trafficSequence;
      delete p.taxiHeld;
      if (p.manualGround && p.controller === 'ground')
        p.groundRequest = 'crossing';
      if (p.controller === 'tower' && shouldReportHold(p, p.nextCrossingRunway))
        info(s, 'Holding short of runway ' + p.nextCrossingRunway + '.', p.id);
    }
    advanceArrival(s, p);
  }

  function beginPushback(
    s: Shift,
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    if (
      (p.pushbackAt ?? Infinity) > s.t ||
      p.pushbackHeld ||
      pushbackBlocked(p, planes, s.t)
    )
      return;
    const path = groundDepartures.get(p.id, p.taxiRoute);
    if (!path) throw new Error('Missing pushback route for ' + p.id);
    p.phase = 'pushing';
    delete p.pushbackAt;
    p.motion.route = [...path.reverse];
  }

  function awaitingTowerHandoff(p: Aircraft) {
    return (
      p.manualGround &&
      p.phase === 'vacated' &&
      p.controller === 'tower' &&
      (!p.arrival || p.crossedRunway)
    );
  }

  function passMonitorPoint(s: Shift, p: Aircraft) {
    if (!p.monitorAt || p.motion.route.length !== p.monitorAt.remaining) return;
    const { taxiway } = p.monitorAt;
    delete p.monitorAt;
    p.controller = 'tower';
    delete p.groundHandoff;
    explicitHold(p, p.rwy);
    if (s.controlMode === 'ground') creditMovement(s, 'departures');
    info(s, 'Monitoring Tower passing taxiway ' + taxiway + '.', p.id);
  }

  return function stepGround(
    s: Shift,
    p: Aircraft,
    dt: number,
    distance: number,
    planes: readonly AircraftSnapshot[],
    mergeLimit: number,
    resumeSurfacePlan: ResumeSurfacePlan,
  ) {
    const r = lane(p.rwy),
      q = p.motion;

    if (spacing.releasePassedTraffic(p, planes) === 'unable')
      radioCue(s, p, 'unablePlan', 'reply', 'plan-blocked');
    // Runway exits and authorized crossings retain their own occupancy rules.
    const sharesSurface =
      p.arrival && (p.phase === 'exiting' || p.phase === 'crossing')
        ? onExitTaxiway
        : onGround;
    const taxi = (push = false) =>
      advanceAircraft(
        q,
        {
          mode: 'ground',
          speed: push
            ? PUSHBACK_SPEED
            : p.controller === 'ramp'
              ? Math.min(PARKING_SPEED, q.perf.taxi)
              : surfacePaceSpeed(p, exitTaxiSpeed(s, p)),
          push,
          stopping:
            p.taxiHeld || (p.manualGround && p.groundRequest === 'taxi'),
          cornering: true,
          trafficDistance: distance,
          stopDistance: Math.min(
            surfaceStopDistance(planes, p, r, sharesSurface),
            mergeLimit,
            taxiwayHoldDistance(p),
          ),
        },
        dt,
      );
    switch (p.phase) {
      case 'gate':
        beginPushback(s, p, planes);
        break;
      case 'pushing':
        if (taxi(true).routeDone) {
          if (p.manualGround) finishPushback(s, p);
          else continueGroundTaxi(p, 0);
        }
        break;
      case 'taxiIn':
        if (p.groundRequest === 'taxi') {
          if (p.taxiReadyAt !== undefined && s.t >= p.taxiReadyAt)
            delete p.taxiReadyAt;
          break;
        }
        if (taxi().routeDone) {
          delete p.taxiHeld;
          finishTaxiLeg(s, p, resumeSurfacePlan);
        } else passMonitorPoint(s, p);
        break;
      case 'holdingCross':
        waitAtArrivalCrossing(s, p, planes);
        break;
      case 'crossing':
        if (taxi().routeDone) finishCrossing(s, p, resumeSurfacePlan);
        break;
      case 'exiting':
      case 'vacated':
      case 'taxi':
        if (awaitingTowerHandoff(p)) break;
        finishExitTaxi(s, p, taxi().routeDone === true, resumeSurfacePlan);
        break;
    }
  };
}
