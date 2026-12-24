import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { RunwayExit } from '../runway-operations/exits.ts';
import type { Point } from '../types.ts';
import { pathNearPoints } from './spacing.ts';
import { opposingCorridors, taxiCorridor } from './merge.ts';

function opposing(path: readonly Point[], other: readonly Point[]) {
  return (
    path.length > 1 &&
    other.length > 1 &&
    opposingCorridors(
      taxiCorridor(path[0], path.slice(1)),
      taxiCorridor(other[0], other.slice(1)),
    )
  );
}

// Local spacing cannot untangle aircraft once they meet head-on. Reserve
// opposing pavement on the last crossing (or direct exit) and taxi clearance.
export function createApronAccess(
  geometry: ReturnType<typeof createAirportGeometry>,
  usedExit: (p: AircraftSnapshot) => RunwayExit | undefined,
) {
  const { lane, localToWorld, groundArrival } = geometry;
  function remaining(p: AircraftSnapshot) {
    const r = lane(p.rwy);
    return [
      [p.x, p.z] as Point,
      ...p.motion.route.map((pt) => localToWorld(r, pt)),
    ];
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
      const route = remaining(o);
      return opposing(path, route) || pathNearPoints(route, [path[0]]);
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
        return o.phase === 'taxiIn' && opposing(remaining(o), path);
      if (o.arrivalTaxi) return opposing(remaining(o), path);
      if (!['crossing', 'exiting', 'vacated', 'taxi'].includes(o.phase))
        return false;
      const exit = usedExit(o);
      const completed =
        (o.arrivalCrossingIndex ?? 0) + Number(o.phase === 'crossing');
      return (
        !!exit &&
        completed === exit.crossings.length &&
        opposing(inbound(o, exit), path)
      );
    });
  }
  return { blockedArrival, crossingBlocked, taxiBlocked };
}
