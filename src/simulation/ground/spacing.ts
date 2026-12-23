import { corridorClearance, findMerge, taxiCorridor } from './merge.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Motion, Point } from '../types.ts';
import { aircraftOrder, type AircraftSnapshot } from '../movement/snapshot.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import type { createTraffic } from './traffic.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';

export const onGround = (p: { phase: string; motion?: Pick<Motion, 'y'> }) =>
  p.motion != null &&
  p.motion.y <= 4 &&
  !['final', 'parked', 'departed'].includes(p.phase);

export function pathNearPoints(
  path: readonly Point[],
  points: readonly Point[],
) {
  for (let i = 0; i < path.length; i++) {
    const [ax, az] = path[Math.max(0, i - 1)];
    const [bx, bz] = path[i];
    const dx = bx - ax,
      dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    if (
      points.some(([x, z]) => {
        const t = lengthSquared
          ? Math.max(
              0,
              Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared),
            )
          : 0;
        return Math.hypot(x - ax - t * dx, z - az - t * dz) < SURFACE_SPACING;
      })
    )
      return true;
  }
  return false;
}

function side([ax, az]: Point, [bx, bz]: Point, [x, z]: Point) {
  return (bx - ax) * (z - az) - (bz - az) * (x - ax);
}

export function pathsConflict(a: readonly Point[], b: readonly Point[]) {
  if (pathNearPoints(a, b) || pathNearPoints(b, a)) return true;
  // Long intersecting segments can have every waypoint outside the spacing limit.
  for (let i = 1; i < a.length; i++) {
    const p = a[i - 1],
      q = a[i];
    for (let j = 1; j < b.length; j++) {
      const r = b[j - 1],
        s = b[j];
      if (
        side(p, q, r) * side(p, q, s) < 0 &&
        side(r, s, p) * side(r, s, q) < 0
      )
        return true;
    }
  }
  return false;
}
export function createGroundSpacing(
  geometry: ReturnType<typeof createAirportGeometry>,
  groundDepartures: ReturnType<typeof createTraffic>['groundDepartures'],
  usedExit: ReturnType<typeof createRunwayExits>['usedExit'],
) {
  const { lane, localToWorld, worldToLocal } = geometry;
  function crossingExitPath(p: Aircraft | AircraftSnapshot) {
    const route = usedExit(p);
    const index = p.arrivalCrossingIndex ?? 0;
    const leg = route?.crossings[index];
    if (!leg) return [];
    return [
      leg.points[leg.points.length - 1],
      ...leg.after,
      ...(route.crossings[index + 1] ? [] : route.ground),
    ].map((point) => localToWorld(lane(p.rwy), point));
  }
  function apronTaxiPath(p: AircraftSnapshot) {
    const laneForAircraft = lane(p.rwy);
    const remaining = [...p.motion.route];
    if (
      p.manualGround &&
      !p.arrivalTaxi &&
      (p.phase === 'vacated' || p.groundRequest === 'taxi')
    )
      remaining.push(...(usedExit(p)?.ground ?? []));
    return [
      [p.x, p.z] as Point,
      ...remaining.map((point) => localToWorld(laneForAircraft, point)),
    ];
  }
  function clearOfApronTraffic(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    const path = crossingExitPath(p);
    return !planes.some((o) => {
      if (o.id === p.id) return false;
      if (!o.arrival) return onGround(o) && pathNearPoints(path, [[o.x, o.z]]);
      const apronTaxi =
        (o.phase === 'taxi' || o.phase === 'vacated') && !o.nextCrossingRunway;
      const crossingHasPriority =
        o.phase === 'crossing' ||
        (o.phase === 'holdingCross' &&
          (o.crossingRequest ||
            (o.controller === 'ground' && aircraftOrder(o, p) < 0)));
      if (!apronTaxi && !crossingHasPriority) return false;
      const otherPath = apronTaxi ? apronTaxiPath(o) : crossingExitPath(o);
      return pathsConflict(path, otherPath);
    });
  }
  function trafficAhead(
    planes: readonly AircraftSnapshot[],
    p: AircraftSnapshot,
  ) {
    const q = p.motion,
      to = q.route[0];
    if (!to) return Infinity;
    const [x, z] = localToWorld(lane(p.rwy), to);
    const dx = x - p.x,
      dz = z - p.z,
      d = Math.hypot(dx, dz);
    if (d < 0.01) return Infinity;
    let distance = Infinity;
    for (const o of planes) {
      if (
        o.id === p.id ||
        o.motion.y > 4 ||
        ['parked', 'departed', 'final'].includes(o.phase)
      )
        continue;
      const u = o.x - p.x,
        v = o.z - p.z,
        along = (u * dx + v * dz) / d;
      if (along > 0 && Math.abs(u * dz - v * dx) / d < 43)
        distance = Math.min(distance, along);
    }
    return distance;
  }
  function surfaceStopDistance(
    planes: readonly AircraftSnapshot[],
    p: Aircraft,
    r: ReturnType<typeof lane>,
    sharesSurface: (other: AircraftSnapshot) => boolean,
    to = p.motion.route[0],
  ) {
    const q = p.motion;
    if (!to) return Infinity;
    const dx = to[0] - q.x,
      dz = to[1] - q.z,
      length = Math.hypot(dx, dz);
    if (!length) return Infinity;
    let limit = Infinity;
    for (const o of planes) {
      if (o.id === p.id || !sharesSurface(o)) continue;
      const [x, z] = worldToLocal(r, [o.x, o.z]);
      const u = x - q.x,
        v = z - q.z;
      const along = (u * dx + v * dz) / length;
      const across = (u * dz - v * dx) / length;
      if (along > 0 && Math.abs(across) < SURFACE_SPACING) {
        const edge = along - Math.sqrt(SURFACE_SPACING ** 2 - across ** 2);
        limit = Math.min(limit, Math.max(0, edge));
      }
    }
    return limit;
  }
  function surfaceMergeLimits(planes: readonly AircraftSnapshot[]) {
    const limits = new Map<string, number>();
    const taxiing = planes.filter(
      (p) =>
        p.motion.route.length &&
        (p.arrival
          ? p.phase === 'taxi' ||
            p.phase === 'vacated' ||
            p.phase === 'crossing'
          : (p.phase === 'taxiIn' || p.phase === 'pushing') &&
            groundDepartures.has(p.id)),
    );
    if (taxiing.length < 2) return limits;
    const routes = taxiing.map((p) => {
      const r = lane(p.rwy);
      const route = p.motion.route.map((point) => localToWorld(r, point));
      // Reserve the turn out of pushback before another aircraft can enter
      // the lane the departure needs to clear the stand.
      if (p.phase === 'pushing')
        route.push(
          ...groundDepartures.get(p.id, p.taxiRoute)!.firstTaxiPath.slice(1),
        );
      // Protect the far side of an authorized crossing until it has cleared.
      // A clearance may arrive well after the original request for a gap.
      if (p.phase === 'crossing') route.push(...crossingExitPath(p).slice(1));
      return {
        p,
        path: taxiCorridor([p.x, p.z], route),
        firstEntry: Infinity,
      };
    });
    const junctions = [];
    for (let i = 0; i < routes.length; i++) {
      const a = routes[i]!;
      for (let j = i + 1; j < routes.length; j++) {
        const b = routes[j]!;
        const entries = findMerge(a.path, b.path);
        if (!entries) continue;
        const [aEntry, bEntry] = entries;
        a.firstEntry = Math.min(a.firstEntry, aEntry);
        b.firstEntry = Math.min(b.firstEntry, bEntry);
        junctions.push({ a, b, aEntry, bEntry });
      }
    }
    for (const { a, b, aEntry, bEntry } of junctions) {
      // An occupant has right of way. A common order for the approaching
      // aircraft avoids cyclic yielding between consecutive intersections.
      const aInside = aEntry < 1e-6;
      const bInside = bEntry < 1e-6;
      const priority =
        aInside && bInside
          ? corridorClearance(a.path.start, b.path) -
            corridorClearance(b.path.start, a.path)
          : Number(bInside) - Number(aInside) ||
            Number(b.p.phase === 'crossing') -
              Number(a.p.phase === 'crossing') ||
            a.firstEntry - b.firstEntry;
      const aFirst =
        Math.abs(priority) < 1e-6 ? aircraftOrder(a.p, b.p) < 0 : priority < 0;
      const loser = aFirst ? b : a;
      const entry = aFirst ? bEntry : aEntry;
      // Leave room for the movement integrator's waypoint snap.
      const hold = Math.max(0, entry - 0.05);
      limits.set(
        loser.p.id,
        Math.min(limits.get(loser.p.id) ?? Infinity, hold),
      );
    }
    return limits;
  }

  return {
    clearOfApronTraffic,
    trafficAhead,
    surfaceStopDistance,
    surfaceMergeLimits,
  };
}
