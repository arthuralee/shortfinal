import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Aircraft } from '../types.ts';
import type { createRunwayOccupancy } from './occupancy.ts';

type Geometry = ReturnType<typeof createAirportGeometry>;

// Reserve intersecting strips as well as reciprocal directions. Parallel
// runways must still be usable at the same time.
function runwayConflicts(mission: Mission, geometry: Geometry) {
  const names = Object.keys(mission.airport.directions);
  const conflicts = new Map<string, Set<string>>();
  for (const a of names) {
    const { start, end } = mission.airport.pavements[geometry.lane(a).pavement];
    const shared = new Set<string>();
    for (const b of names) {
      const lane = geometry.protectedArea(b);
      if (
        geometry.samePavement(a, b) ||
        geometry.segmentThrough(lane, start, end, lane.clear)
      )
        shared.add(b);
    }
    conflicts.set(a, shared);
  }
  return (a: string, b: string) =>
    !!(conflicts.get(a)?.has(b) || conflicts.get(b)?.has(a));
}

// Allow time to line up, build thrust, rotate and climb clear.
export const runwayMargin = (p: Aircraft, crossing: boolean) =>
  crossing ? 30 : 30 + p.motion.perf.rotation / p.motion.perf.takeoffAccel;

export function createRunwayTraffic(
  mission: Mission,
  geometry: Geometry,
  reservation: ReturnType<typeof createRunwayOccupancy>['reservation'],
) {
  const conflicts = runwayConflicts(mission, geometry);

  const secondsToLanding = (p: Aircraft) =>
    (p.motion.x - geometry.lane(p.rwy).threshold) / p.motion.spd;
  function blocker(
    p: Aircraft,
    runway: string,
    planes: readonly Aircraft[],
    seconds: number,
  ) {
    return planes.find((o) => {
      if (o === p) return false;
      if (reservation(o, runway)) return true;
      const other = o.crossingRunway ?? o.rwy;
      if (!conflicts(runway, other)) return false;
      if (o.phase === 'final') return secondsToLanding(o) < seconds;
      return reservation(o, other);
    });
  }

  return { conflicts, secondsToLanding, blocker };
}
