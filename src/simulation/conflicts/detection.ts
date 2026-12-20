import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Shift } from '../types.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { createRunwayOccupancy } from '../runway-operations/occupancy.ts';
import { MIN_SEPARATION } from '../movement/aircraft-dynamics.ts';

export function createConflictDetection(
  mission: Mission,
  protectedArea: ReturnType<typeof createAirportGeometry>['protectedArea'],
  physicallyOccupies: ReturnType<
    typeof createRunwayOccupancy
  >['physicallyOccupies'],
  info: ReturnType<typeof createTowerEvents>['info'],
) {
  const {
    airport: { directions },
    active,
  } = mission;
  const monitoredRunways = new Map(
    [
      ...active,
      ...[...mission.arrivalCrossings.values()].flat(2),
      ...[...mission.groundRoutes.values()].flatMap((route) =>
        route.crossings.map((crossing) => crossing.runway),
      ),
    ].map((runway) => [directions[runway].pavement, protectedArea(runway)]),
  );
  const pairKey = (a: Aircraft, b: Aircraft) =>
    JSON.stringify([a.id, b.id].sort());
  const pairNames = (a: Aircraft, b: Aircraft) =>
    (a.callsign ?? a.id) + ' and ' + (b.callsign ?? b.id);
  function checkRunwayConflicts(s: Shift, planes: readonly Aircraft[]) {
    const previous = new Set(s.runwayConflicts);
    const current = new Set<string>();
    for (const [pavement, r] of monitoredRunways) {
      const usesRunway = (p: Aircraft) =>
        directions[p.crossingRunway ?? p.rwy].pavement === pavement;
      const occupants = planes.filter((p) => physicallyOccupies(p, r.rwy));
      for (let i = 0; i < occupants.length; i++) {
        const a = occupants[i];
        for (const b of occupants.slice(i + 1)) {
          if (!usesRunway(a) && !usesRunway(b)) continue;
          const pair = pairKey(a, b);
          if (!previous.has(pair) && !current.has(pair)) {
            s.conflicts++;
            s.score -= 100;
            info(
              s,
              'Runway ' +
                r.rwy +
                ' conflict: ' +
                pairNames(a, b) +
                ' occupying the runway together.',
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
    let closest: [Aircraft, Aircraft] | undefined;
    let minSquared = MIN_SEPARATION ** 2;
    for (let i = 0; i < planes.length; i++) {
      const a = planes[i];
      for (let j = i + 1; j < planes.length; j++) {
        const b = planes[j];
        const squared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        if (squared < minSquared) {
          closest = [a, b];
          minSquared = squared;
        }
      }
    }
    if (!closest) return;
    const [a, b] = closest;
    const distance = Math.sqrt(minSquared);
    s.separationFailure = { airplanes: [a.id, b.id], distance };
    if (!s.runwayConflicts.includes(pairKey(a, b))) s.conflicts++;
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
