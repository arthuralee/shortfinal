import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { createTraffic } from './traffic.ts';
import type { createGroundSpacing } from './spacing.ts';
import { onGround } from './spacing.ts';
import {
  onExitTaxiway,
  type createRunwayExits,
} from '../runway-operations/exits.ts';
import {
  advanceAircraft,
  PUSHBACK_SPEED,
} from '../movement/aircraft-dynamics.ts';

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
  exits: Pick<ReturnType<typeof createRunwayExits>, 'arrivalLeg' | 'usedExit'>,
  spacing: ReturnType<typeof createGroundSpacing>,
  events: Pick<ReturnType<typeof createTowerEvents>, 'info' | 'radioCue'>,
) {
  const { lane, localToWorld, onRunway, protectedArea } = geometry;
  const { continueGroundTaxi, groundDepartures } = traffic;
  const { arrivalLeg, usedExit } = exits;
  const { surfaceStopDistance, clearOfApronTraffic } = spacing;
  const { info, radioCue } = events;
  function requestGroundCrossing(s: Shift, p: Aircraft, runway: string) {
    p.crossingRequest = p.holdShortRunway = runway;
    const reportHold = shouldReportHold(p, runway);
    if (p.arrival)
      info(
        s,
        'Ground requests crossing runway ' +
          runway +
          ' for ' +
          (p.callsign ?? p.id) +
          '.',
        p.id,
        'request',
      );
    else if (reportHold)
      radioCue(s, p, 'departureCheckIn', 'request', undefined, runway);
  }

  return function stepGround(
    s: Shift,
    p: Aircraft,
    dt: number,
    distance: number,
    planes: readonly AircraftSnapshot[],
    mergeLimit: number,
    resumeSurfacePlan: (shift: Shift, aircraft: Aircraft) => void,
  ) {
    const r = lane(p.rwy),
      q = p.motion;
    let out;
    const advance: (
      control: Parameters<typeof advanceAircraft>[1],
    ) => ReturnType<typeof advanceAircraft> = (control) =>
      advanceAircraft(q, control, dt);
    const taxiArrival = () =>
      advance({
        mode: 'ground',
        speed: q.perf.taxi,
        cornering: true,
        trafficDistance: distance,
        stopDistance: surfaceStopDistance(planes, p, r, onExitTaxiway),
      });
    const taxiDeparture = (push: boolean) =>
      advance({
        mode: 'ground',
        speed: push ? PUSHBACK_SPEED : q.perf.taxi,
        push,
        cornering: true,
        trafficDistance: distance,
        stopDistance: Math.min(
          surfaceStopDistance(planes, p, r, onGround),
          mergeLimit,
        ),
      });
    switch (p.phase) {
      case 'gate':
        if (
          p.pushbackAt !== undefined &&
          !p.pushbackHeld &&
          s.t >= p.pushbackAt
        ) {
          p.phase = 'pushing';
          delete p.pushbackAt;
          q.route = [...groundDepartures.get(p.id).reverse];
        }
        break;
      case 'pushing':
        if (taxiDeparture(true).routeDone) continueGroundTaxi(p, 0);
        break;
      case 'taxiIn':
        if (!taxiDeparture(false).routeDone) break;
        if (!continueGroundTaxi(p, (p.groundLeg ?? -1) + 1)) {
          p.phase = 'holding';
          p.controller = 'tower';
          delete p.groundLeg;
          if (shouldReportHold(p, p.rwy)) radioCue(s, p, 'departureCheckIn');
        } else {
          const target = groundDepartures.get(p.id)?.legs[p.groundLeg].runway;
          if (target) requestGroundCrossing(s, p, target);
        }
        break;
      case 'holdingCross':
        if (
          p.arrival &&
          p.controller === 'ground' &&
          !p.crossingRequest &&
          clearOfApronTraffic(p, planes)
        )
          requestGroundCrossing(s, p, p.nextCrossingRunway);
        break;
      case 'crossing':
        out = p.groundLeg === undefined ? taxiArrival() : taxiDeparture(false);
        if (out.routeDone) {
          if (p.groundLeg !== undefined) {
            info(s, 'Runway ' + p.crossingRunway + ' crossed and clear.', p.id);
            delete p.crossingRunway;
            delete p.surfacePlan;
            continueGroundTaxi(p, p.groundLeg + 1);
            break;
          }
          p.phase = p.controller === 'ground' ? 'taxi' : 'vacated';
          p.crossedRunway = p.crossingRunway;
          info(s, 'Runway ' + p.crossedRunway + ' crossed and clear.', p.id);
          delete p.crossingRunway;
          q.route = [...arrivalLeg(p).after];
          p.arrivalCrossingIndex = (p.arrivalCrossingIndex ?? 0) + 1;
          p.nextCrossingRunway = arrivalLeg(p)?.runway;
          if (p.phase === 'taxi' && !p.nextCrossingRunway)
            q.route.push(...usedExit(p).ground);
          resumeSurfacePlan(s, p);
        }
        break;
      case 'exiting':
      case 'vacated':
      case 'taxi':
        out = taxiArrival();
        if (
          p.phase === 'exiting' &&
          !onRunway(protectedArea(p.rwy), localToWorld(r, [q.x, q.z]))
        ) {
          p.phase = 'vacated';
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
          out.routeDone
        ) {
          p.phase = 'holdingCross';
          if (
            p.controller === 'tower' &&
            shouldReportHold(p, p.nextCrossingRunway)
          )
            info(
              s,
              'Holding short of runway ' + p.nextCrossingRunway + '.',
              p.id,
            );
        }
        if (p.phase === 'taxi' && out.routeDone && !q.route.length) {
          p.phase = 'parked';
          s.moved++;
          s.score += 100;
          info(s, 'Aircraft reached the apron.', p.id);
        }
        break;
    }
  };
}
