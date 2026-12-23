import type { createAirportGeometry } from '../../airports/geometry.ts';
import { usesOpposingEdges } from '../../airports/ground-network.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { RunwayExit } from '../runway-operations/exits.ts';
import type { Point } from '../types.ts';
import { pathNearPoints } from './spacing.ts';

// Local spacing cannot untangle aircraft once they meet head-on. Reserve
// opposing pavement on the last crossing (or direct exit) and taxi clearance.
export function createApronAccess(
  geometry: ReturnType<typeof createAirportGeometry>,
  usedExit: (p: AircraftSnapshot) => RunwayExit | undefined,
) {
  const { lane, localToWorld, groundArrival } = geometry;
  function remaining(p: AircraftSnapshot) {
    const r = lane(p.rwy);
    return p.motion.route.map((pt) => localToWorld(r, pt));
  }

  function inbound(p: AircraftSnapshot, exit: RunwayExit) {
    const r = lane(p.rwy);
    const tail = exit.ground.map((pt) => localToWorld(r, pt));
    if (exit.name && p.arrivalStand)
      tail.push(
        ...groundArrival(p.rwy, exit.name, p.arrivalStand).taxi.slice(1),
      );
    return tail;
  }

  function blockedArrival(
    p: AircraftSnapshot,
    exit: RunwayExit,
    planes: readonly AircraftSnapshot[],
  ) {
    if (!p.arrival || !p.arrivalStand) return false;
    const departures = planes.filter(
      (o) => !o.arrival && o.phase === 'taxiIn' && o.motion.route.length,
    );
    if (!departures.length) return false;
    const path = inbound(p, exit);
    const last = exit.crossings.at(-1)?.points.at(-1) ?? exit.exit.at(-1)!;
    path.unshift(localToWorld(lane(p.rwy), last));
    return departures.some((o) => {
      const route: Point[] = [[o.x, o.z], ...remaining(o)];
      return usesOpposingEdges(path, route) || pathNearPoints(route, [path[0]]);
    });
  }

  function crossingBlocked(
    p: AircraftSnapshot,
    planes: readonly AircraftSnapshot[],
  ) {
    if (!p.arrival) return false;
    const exit = usedExit(p);
    return (
      !!exit &&
      (p.arrivalCrossingIndex ?? 0) + 1 === exit.crossings.length &&
      blockedArrival(p, exit, planes)
    );
  }

  function taxiBlocked(
    path: Point[],
    planes: readonly AircraftSnapshot[],
    self?: string,
  ) {
    return planes.some((o) => {
      if (o.id === self) return false;
      if (!o.arrival)
        return o.phase === 'taxiIn' && usesOpposingEdges(remaining(o), path);
      if (o.arrivalTaxi) return usesOpposingEdges(remaining(o), path);
      if (!['crossing', 'exiting', 'vacated', 'taxi'].includes(o.phase))
        return false;
      const exit = usedExit(o);
      const completed =
        (o.arrivalCrossingIndex ?? 0) + Number(o.phase === 'crossing');
      return (
        !!exit &&
        completed === exit.crossings.length &&
        usesOpposingEdges(inbound(o, exit), path)
      );
    });
  }
  return { blockedArrival, crossingBlocked, taxiBlocked };
}
