import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { createGroundSpacing } from '../ground/spacing.ts';
import {
  advanceAircraft,
  stoppingSpeed,
} from '../movement/aircraft-dynamics.ts';
import {
  type ExitDecision,
  exitSpeed,
  EXIT_SPEED_TOLERANCE,
  onExitTaxiway,
} from './exits.ts';

export function stepArrivalRollout(
  s: Shift,
  p: Aircraft,
  dt: number,
  r: ReturnType<ReturnType<typeof createAirportGeometry>['lane']>,
  arrivalExit: ExitDecision | undefined,
  stopDistance: ReturnType<typeof createGroundSpacing>['surfaceStopDistance'],
  planes: readonly AircraftSnapshot[],
  info: ReturnType<typeof createTowerEvents>['info'],
) {
  const q = p.motion;
  const advance = (control: Parameters<typeof advanceAircraft>[1]) =>
    advanceAircraft(q, control, dt);
  if (p.requestedExit && p.requestedExit !== arrivalExit?.route.name) {
    info(
      s,
      'Missed taxiway ' + p.requestedExit + '. Continuing rollout.',
      p.id,
      'advisory',
    );
    delete p.requestedExit;
    delete p.surfacePlan;
    delete p.surfacePlanAcknowledged;
  }
  if (!arrivalExit) {
    delete p.exitName;
    delete p.runwayExit;
    advance({ mode: 'rollout', speed: 0 });
    if (q.spd === 0) {
      p.phase = 'runwaystop';
      const reason =
        q.x < 0 ? 'Aircraft overran runway ' : 'Aircraft stopped on runway ';
      info(s, reason + p.rwy + '.', p.id, 'alert');
    }
    return;
  }
  const { route, open } = arrivalExit;
  const exit = route.exit[0][0];
  const turnSpeed = exitSpeed(q, route);
  p.exitName = route.name;
  p.runwayExit = exit;
  const waypoint = open
    ? exit
    : Math.max(
        exit,
        q.x - stopDistance(planes, p, r, onExitTaxiway, [exit, 0]),
      );
  // Check the braking limit at the end of a coasting step. Otherwise
  // a long tick can carry the aircraft past the last braking point.
  const target = stoppingSpeed(
    q.perf.brake,
    q.x - waypoint - q.spd * dt,
    open ? turnSpeed : 0,
  );
  const out = advance({
    mode: 'rollout',
    speed: Math.min(open ? Math.max(q.spd, turnSpeed) : q.spd, target),
    acceleration: Math.min(1.65, q.perf.takeoffAccel * 0.65),
    waypoint,
    waypointSpeed: open ? turnSpeed + EXIT_SPEED_TOLERANCE : 0,
  });
  if (out.reachedWaypoint && open) {
    p.phase = 'exiting';
    p.nextCrossingRunway = route.crossings[0]?.runway;
    q.transferGroundSpeed = true;
    q.route = route.exit.slice(1);
    if (!route.name) p.skipped = exit === r.lateExit;
  }
}
