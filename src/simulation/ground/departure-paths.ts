import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Point } from '../types.ts';
import { rankTaxiRoutes, type taxiTraffic } from './recommendations.ts';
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
    const legs: (
      | { points: Point[]; runway?: undefined }
      | { points: Point[]; runway: string; hold: Point }
    )[] = [];
    let last = 0;
    for (const crossing of paths.crossings) {
      legs.push({ points: taxi.slice(last + 1, crossing.from + 1) });
      legs.push({
        points: taxi.slice(crossing.from + 1, crossing.to + 1),
        runway: crossing.runway,
        hold: taxi[crossing.from],
      });
      last = crossing.to;
    }
    legs.push({ points: taxi.slice(last + 1) });
    const spawnArea = paths.pushback.length ? paths.pushback : [start];

    let first: Point[] | undefined;
    return {
      entry: paths.entry,
      spawnArea,
      pushbackLength: paths.pushbackLength,
      parkedAt,
      reverse,
      legs,
      hold: taxi.at(-1)!,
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
  const byStand = new Map<string, Paths[]>();
  function options(id: string) {
    if (!mission.groundRoutes.has(id)) return [];
    const stand = mission.fleet[id].departureStand;
    const runway = mission.assignments.get(id)!;
    const key = JSON.stringify([stand, runway]);
    let routes = byStand.get(key);
    if (!routes) {
      routes = geometry.groundDepartureOptions(stand, runway);
      byStand.set(key, routes);
    }
    return routes;
  }
  function resolve(id: string, route?: string) {
    return route === undefined
      ? mission.groundRoutes.get(id)
      : options(id).find(({ label }) => label === route);
  }
  function get(id: string, route?: string) {
    const path = resolve(id, route);
    if (path) return projected(path, mission.assignments.get(id)!);
  }
  function projected(path: Paths, runway: string) {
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
  }
  return {
    routes: options,
    resolve,
    preview(id: string, route?: string) {
      const path = resolve(id, route);
      if (!path) return;
      return {
        taxi: path.taxi.map(([x, z]): Point => [x, z]),
        crossings: path.crossings.map(({ runway }) => runway),
        entry: path.entry,
        isDefaultEntry: path.isDefaultEntry,
      };
    },
    has: (id: string) => mission.groundRoutes.has(id),
    get,
    labels: (id: string) =>
      options(id).flatMap(({ label }) => (label ? [label] : [])),
    choices: (id: string) =>
      options(id).map((path) => projected(path, mission.assignments.get(id)!)),
    recommend(
      id: string,
      traffic: () => ReturnType<typeof taxiTraffic>,
      activeRunway: (runway: string) => boolean,
    ) {
      const routes = options(id).filter(({ isDefaultEntry }) => isDefaultEntry);
      if (routes.length < 2) return;
      const [best] = rankTaxiRoutes(routes, traffic(), activeRunway);
      if (best.label !== resolve(id)?.label) return best.label;
    },
  };
}
