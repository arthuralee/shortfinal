import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Point } from '../types.ts';
type Geometry = ReturnType<typeof createAirportGeometry>;
type Paths = NonNullable<ReturnType<Geometry['groundDeparture']>>;

export function departurePaths(mission: Mission, geometry: Geometry) {
  const { lane, worldToLocal, localToWorld } = geometry;
  function project(paths: Paths, runway: string) {
    const r = lane(runway);
    const start = paths.pushback[0] ?? paths.taxi[0];
    const parkedAt = worldToLocal(r, start);
    const reverse = paths.pushback.slice(1).map((p) => worldToLocal(r, p));
    const taxi = paths.taxi.map((p) => worldToLocal(r, p));
    const legs: { points: Point[]; runway?: string }[] = [];
    let last = 0;
    for (const crossing of paths.crossings) {
      legs.push({ points: taxi.slice(last + 1, crossing.from + 1) });
      legs.push({
        points: taxi.slice(crossing.from + 1, crossing.to + 1),
        runway: crossing.runway,
      });
      last = crossing.to;
    }
    legs.push({ points: taxi.slice(last + 1) });
    const spawnArea = paths.pushback.length ? paths.pushback : [start];

    let first: Point[] | undefined;
    return {
      spawnArea,
      pushbackLength: paths.pushbackLength,
      parkedAt,
      reverse,
      legs,
      get firstTaxiPath() {
        return (first ??= [
          spawnArea.at(-1)!,
          ...legs[0]!.points.map((p) => localToWorld(r, p)),
        ]);
      },
    };
  }
  // Flights may share a route but cross the same pavement in opposite
  // directions. Project into each runway's frame on first admission.
  const byPath = new WeakMap<Paths, Map<string, ReturnType<typeof project>>>();
  return {
    has: (id: string) => mission.groundRoutes.has(id),
    get(id: string) {
      const path = mission.groundRoutes.get(id);
      if (!path) return;
      const runway = mission.assignments.get(id)!;
      let byRunway = byPath.get(path);
      if (!byRunway) {
        byRunway = new Map();
        byPath.set(path, byRunway);
      }
      let result = byRunway.get(runway);
      if (!result) {
        result = project(path, runway);
        byRunway.set(runway, result);
      }
      return result;
    },
  };
}
