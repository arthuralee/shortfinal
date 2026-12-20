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

export function pathNearPoints(path: Point[], points: Point[]) {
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

export function pathsConflict(a: Point[], b: Point[]) {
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
      leg.points.at(-1),
      ...leg.after,
      ...(route.crossings[index + 1] ? [] : route.ground),
    ].map((point) => localToWorld(lane(p.rwy), point));
  }
  function clearOfApronTraffic(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    const path = crossingExitPath(p);
    return !planes.some((o) => {
      if (o.id === p.id || !o.arrival) return false;
      const apronTaxi =
        (o.phase === 'taxi' || o.phase === 'vacated') && !o.nextCrossingRunway;
      const crossingHasPriority =
        o.phase === 'crossing' ||
        (o.phase === 'holdingCross' &&
          o.controller === 'ground' &&
          (o.crossingRequest || aircraftOrder(o, p) < 0));
      if (!apronTaxi && !crossingHasPriority) return false;
      const otherPath = apronTaxi
        ? [
            [o.x, o.z] as Point,
            ...o.motion.route.map((point) => localToWorld(lane(o.rwy), point)),
          ]
        : crossingExitPath(o);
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
  // Look ahead at apron merges: yield before the common pavement, not
  // nose-to-nose at the existing surface-spacing limit. The closer aircraft
  // has priority (stable id breaks ties). Runway crossings are still handled
  // exclusively by the runway clearance/occupancy rules.
  const MERGE_LOOKAHEAD = 220;
  function departureMergeLimits(planes: readonly AircraftSnapshot[]) {
    const taxiing = planes.filter(
      (p) => p.phase === 'taxiIn' && groundDepartures.has(p.id),
    );
    const samples = taxiing.map((p) => {
      const r = lane(p.rwy);
      const points = [
        [p.x, p.z] as Point,
        ...p.motion.route.map((point) => localToWorld(r, point)),
      ];
      const path = [{ x: p.x, z: p.z, distance: 0 }];
      let distance = 0,
        next = 15;
      for (let i = 1; i < points.length && next <= MERGE_LOOKAHEAD; i++) {
        const [ax, az] = points[i - 1],
          [bx, bz] = points[i];
        const length = Math.hypot(bx - ax, bz - az);
        if (!length) continue;
        while (next <= distance + length && next <= MERGE_LOOKAHEAD) {
          const f = (next - distance) / length;
          path.push({
            x: ax + f * (bx - ax),
            z: az + f * (bz - az),
            distance: next,
          });
          next += 15;
        }
        distance += length;
      }
      return { p, path };
    });
    const limits = new Map<string, number>();
    for (let i = 0; i < samples.length; i++) {
      const a = samples[i];
      for (let j = i + 1; j < samples.length; j++) {
        const b = samples[j];
        if (Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z) > MERGE_LOOKAHEAD * 2 + 30)
          continue;
        let merge: [number, number] | undefined;
        for (const x of a.path)
          for (const y of b.path) {
            if (merge && x.distance + y.distance >= merge[0] + merge[1])
              continue;
            if (Math.hypot(x.x - y.x, x.z - y.z) < 25)
              merge = [x.distance, y.distance];
          }
        if (!merge) continue;
        const [aDistance, bDistance] = merge;
        const aFirst =
          aDistance < bDistance || (aDistance === bDistance && a.p.id < b.p.id);
        const loser = aFirst ? b : a;
        const distance = aFirst ? bDistance : aDistance;
        const hold = Math.max(0, distance - SURFACE_SPACING - 25);
        limits.set(
          loser.p.id,
          Math.min(limits.get(loser.p.id) ?? Infinity, hold),
        );
      }
    }
    return limits;
  }

  return {
    clearOfApronTraffic,
    trafficAhead,
    surfaceStopDistance,
    departureMergeLimits,
  };
}
