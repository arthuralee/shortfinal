import {
  closePass,
  runwayConflict,
  resolvePasses,
  type Encounter,
} from '../evaluation.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Point, Shift } from '../types.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { createRunwayOccupancy } from '../runway-operations/occupancy.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type { createTraffic } from '../ground/traffic.ts';
import { pathsConflict } from '../ground/spacing.ts';
import { MIN_SEPARATION } from '../movement/aircraft-dynamics.ts';
import { createRunwayHoldProtection } from './runway-holds.ts';

export function createConflictDetection(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: ReturnType<typeof createRunwayExits>,
  groundDepartures: ReturnType<typeof createTraffic>['groundDepartures'],
  physicallyOccupies: ReturnType<
    typeof createRunwayOccupancy
  >['physicallyOccupies'],
  info: ReturnType<typeof createTowerEvents>['info'],
) {
  const { lane, protectedArea, localToWorld, pathUntilClear } = geometry;
  const protectedPass = createRunwayHoldProtection(
    geometry,
    exits,
    groundDepartures,
  );
  const {
    airport: { directions },
    active,
  } = mission;
  const monitoredRunways = new Map(
    [
      ...active,
      ...[...mission.arrivalCrossings.values()].flat(2),
      ...Object.values(mission.airport.ground?.crossings ?? {}),
    ].map((runway) => [directions[runway].pavement, protectedArea(runway)]),
  );
  // The wider protected strip may belong to the inactive reciprocal.
  const activeNames = new Map(
    active.map((id) => [directions[id].pavement, id]),
  );
  const pairKey = (a: Aircraft, b: Aircraft) =>
    JSON.stringify([a.id, b.id].sort());
  const pairNames = (a: Aircraft, b: Aircraft) =>
    (a.callsign ?? a.id) + ' and ' + (b.callsign ?? b.id);
  function remainingRoute(p: Aircraft): Point[] {
    const q = p.motion;
    if (p.phase === 'rolling' && p.arrival) {
      // Touchdown precedes the first exit allocation by one tick.
      const exit = exits.usedExit(p) ?? exits.feasibleExits(p.rwy, q)[0];
      if (exit) return exit.exit;
      return [[Math.max(0, q.x - q.spd ** 2 / (2 * q.perf.brake)), 0]];
    }
    if (p.phase === 'rolling' && p.clear === 'lineup')
      return [[q.x - q.spd ** 2 / (2 * q.perf.brake), 0]];
    if (
      p.phase === 'rolling' ||
      (p.phase === 'turning' && p.clear === 'takeoff')
    )
      return [...q.route, [0, 0]];
    return q.route;
  }
  function runwayPath(p: Aircraft, area: ReturnType<typeof protectedArea>) {
    const r = lane(p.rwy);
    return pathUntilClear(
      area,
      [p.x, p.z],
      remainingRoute(p).map((point) => localToWorld(r, point)),
    );
  }
  function checkRunwayConflicts(s: Shift, planes: readonly Aircraft[]) {
    const previous = new Set(s.runwayConflicts);
    const current = new Set<string>();
    for (const [pavement, r] of monitoredRunways) {
      const usesRunway = (p: Aircraft) =>
        directions[p.crossingRunway ?? p.rwy].pavement === pavement;
      const occupants = planes.filter((p) => physicallyOccupies(p, r.rwy));
      if (occupants.length < 2) continue;
      const paths = occupants.map((p) => runwayPath(p, r));
      for (let i = 0; i < occupants.length; i++) {
        const a = occupants[i];
        for (let j = i + 1; j < occupants.length; j++) {
          const b = occupants[j];
          if (!usesRunway(a) && !usesRunway(b)) continue;
          if (!pathsConflict(paths[i], paths[j])) continue;
          const pair = pairKey(a, b);
          if (!previous.has(pair) && !current.has(pair)) {
            runwayConflict(s, a, b);
            info(
              s,
              'Runway ' +
                (activeNames.get(pavement) ?? r.rwy) +
                ' conflict: ' +
                pairNames(a, b) +
                ' have overlapping paths.',
              a.id,
              'alert',
            );
          }
          current.add(pair);
        }
      }
    }
    s.activeConflict = current.size > 0;
    s.runwayConflicts = [...current];
  }
  function checkSeparation(s: Shift, planes: readonly Aircraft[]) {
    const active: Encounter[] = [];
    let closest: [Aircraft, Aircraft] | undefined;
    let minSquared = MIN_SEPARATION ** 2;
    for (let i = 0; i < planes.length; i++) {
      const a = planes[i];
      for (let j = i + 1; j < planes.length; j++) {
        const b = planes[j];
        const squared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        closePass(s, a, b, squared, active, protectedPass);
        if (squared < minSquared) {
          closest = [a, b];
          minSquared = squared;
        }
      }
    }
    if (!closest) {
      resolvePasses(s, active, ({ names, id }) =>
        info(s, names + ' passed within 65 m at speed.', id, 'alert'),
      );
      return;
    }
    s.evaluation.closePairs = [];
    const [a, b] = closest;
    const distance = Math.sqrt(minSquared);
    s.separationFailure = { airplanes: [a.id, b.id], distance };
    if (!s.runwayConflicts?.includes(pairKey(a, b))) s.conflicts++;
    s.score = 0;
    s.activeConflict = true;
    s.finished = true;
    info(
      s,
      pairNames(a, b) +
        ' came within ' +
        Math.round(distance) +
        ' m. Shift failed.',
      a.id,
      'alert',
    );
  }

  return { checkRunwayConflicts, checkSeparation };
}
