import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Point } from '../types.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import { rankTaxiRoutes, taxiTraffic } from './recommendations.ts';

export function arrivalPaths(
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: Pick<ReturnType<typeof createRunwayExits>, 'usedExit' | 'taxiBlocked'>,
) {
  const { lane, localToWorld, worldToLocal, groundArrivalOptions } = geometry;
  function routes(p: Aircraft) {
    const name = exits.usedExit(p)?.name;
    return name && p.arrivalStand
      ? groundArrivalOptions(p.rwy, name, p.arrivalStand)
      : [];
  }
  function select(p: Aircraft, destination?: string) {
    const paths = routes(p);
    return destination === undefined
      ? paths[0]
      : paths.find((route) => route.label === destination);
  }
  function preview(p: Aircraft, destination?: string) {
    if (p.groundRequest !== 'taxi') return;
    const exit = exits.usedExit(p);
    const path = select(p, destination);
    if (!exit || (!path && destination !== undefined)) return;
    const r = lane(p.rwy);
    const taxi: Point[] = [
      [p.x, p.z],
      ...[...p.motion.route, ...exit.ground].map((pt) => localToWorld(r, pt)),
    ];
    for (const [x, z] of path?.taxi.slice(1) ?? []) taxi.push([x, z]);
    return { taxi, crossings: [] as string[] };
  }

  function start(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
    destination?: string,
  ) {
    const exit = exits.usedExit(p);
    if (!exit) throw new Error('Missing runway exit for ' + p.id);
    let path = select(p, destination);
    if (!p.manualGround && routes(p).length > 1) {
      const ranked = rankTaxiRoutes(
        routes(p),
        taxiTraffic(p.id, planes, geometry),
      );
      path =
        ranked.find((r) => !exits.taxiBlocked(r.taxi, planes, p.id)) ?? path;
    }
    if (p.arrivalStand && !path)
      throw new Error('Missing arrival route for ' + p.id);
    if (p.manualGround && path && exits.taxiBlocked(path.taxi, planes, p.id))
      return 'Unable, opposing taxi traffic. Hold position or choose another route.';
    p.motion.route.push(...exit.ground);
    if (!path) return;
    const r = lane(p.rwy);
    const afterExit = path.taxi.slice(1).map((pt) => worldToLocal(r, pt));
    p.motion.route.push(...afterExit);
    if (path.label) p.taxiRoute = path.label;
    p.arrivalTaxi = { afterExit: afterExit.length, parking: path.parking };
  }
  return {
    routes,
    select,
    start,
    preview,
    labels: (p: Aircraft) =>
      routes(p).flatMap((r) => (r.label ? [r.label] : [])),
  };
}
