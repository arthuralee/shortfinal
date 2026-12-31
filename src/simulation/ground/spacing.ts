import {
  corridorClearance,
  findMerge,
  taxiCorridor,
  pathPrefix,
} from './merge.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft, Motion, Point } from '../types.ts';
import { aircraftOrder, type AircraftSnapshot } from '../movement/snapshot.ts';
import {
  PARKING_SPEED,
  PUSHBACK_SPEED,
  SURFACE_SPACING,
} from '../movement/aircraft-dynamics.ts';
import type { createTraffic } from './traffic.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import {
  createTrafficSequencing,
  FOLLOW_SPACING,
  intersectionOrder,
  sequencePriority,
} from './sequencing.ts';
import { taxiwayHoldDistance } from './taxi-amendments.ts';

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
  const remainingPath = (p: AircraftSnapshot) =>
    p.motion.route.map((point) => localToWorld(lane(p.rwy), point));
  const sequencing = createTrafficSequencing((p) =>
    taxiCorridor([p.x, p.z], remainingPath(p)),
  );
  function heldJunction(p: Aircraft) {
    const marker = p.taxiwayHold;
    if (marker) return remainingPath(p).at(-1 - marker.remaining);
  }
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
      const spacing =
        p.trafficSequence?.action === 'follow' &&
        p.trafficSequence.target === o.id
          ? FOLLOW_SPACING
          : SURFACE_SPACING;
      if (along > 0 && Math.abs(across) < spacing) {
        const edge = along - Math.sqrt(spacing ** 2 - across ** 2);
        limit = Math.min(limit, Math.max(0, edge));
      }
    }
    return limit;
  }
  function pushbackBlocked(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
    now: number,
  ) {
    const path = groundDepartures.get(p.id, p.taxiRoute);
    if (!path) return false;
    // Account for time spent accelerating from the stand before the reverse
    // corridor is clear. Aircraft already moving on the apron get priority.
    const reverseTime =
      path.pushbackLength / PUSHBACK_SPEED + PUSHBACK_SPEED / 1.65;
    return planes.some((other) => {
      if (other.id === p.id || !onGround(other)) return false;
      const position: Point = [other.x, other.z];
      if (pathNearPoints(path.spawnArea, [position])) return true;
      if (other.phase === 'gate') {
        if (
          other.pushbackHeld ||
          (other.pushbackAt ?? Infinity) > now ||
          aircraftOrder(other, p) > 0
        )
          return false;
        const competing = groundDepartures.get(other.id, other.taxiRoute);
        return (
          !!competing &&
          !pathNearPoints(competing.spawnArea, [[p.x, p.z]]) &&
          pathsConflict(path.spawnArea, competing.spawnArea)
        );
      }
      if (!other.motion.route.length || other.groundRequest === 'taxi')
        return false;
      const speed =
        other.phase === 'pushing'
          ? PUSHBACK_SPEED
          : other.controller === 'ramp'
            ? Math.min(PARKING_SPEED, other.motion.perf.taxi)
            : other.motion.perf.taxi;
      const reach = Math.min(
        other.taxiHeld
          ? other.motion.groundSpeed ** 2 / (2 * other.motion.perf.brake)
          : taxiwayHoldDistance(other),
        SURFACE_SPACING + reverseTime * speed,
      );
      return pathsConflict(
        path.spawnArea,
        pathPrefix(position, remainingPath(other), reach),
      );
    });
  }
  function surfaceMergeLimits(planes: readonly AircraftSnapshot[]) {
    const limits = new Map<string, number>();
    const taxiing = planes.filter(
      (p) =>
        p.motion.route.length &&
        (p.arrival
          ? p.phase === 'taxi' ||
            p.phase === 'vacated' ||
            p.phase === 'crossing' ||
            p.phase === 'exiting'
          : p.phase === 'taxiIn' ||
            p.phase === 'pushing' ||
            p.phase === 'crossing') &&
        p.groundRequest !== 'taxi',
    );
    if (taxiing.length < 2) return limits;
    const routes = taxiing.map((p) => {
      const position: Point = [p.x, p.z];
      let route = remainingPath(p);
      // Reserve the turn out of pushback before another aircraft can enter
      // the lane the departure needs to clear the stand.
      if (p.phase === 'pushing')
        route.push(
          ...groundDepartures.get(p.id, p.taxiRoute)!.firstTaxiPath.slice(1),
        );
      // Protect the far side of an authorized crossing until it has cleared.
      // A clearance may arrive well after the original request for a gap.
      if (p.phase === 'crossing') route.push(...crossingExitPath(p).slice(1));
      const holdDistance = p.taxiHeld
        ? p.motion.groundSpeed ** 2 / (2 * p.motion.perf.brake)
        : taxiwayHoldDistance(p);
      if (holdDistance < Infinity)
        route = pathPrefix(position, route, holdDistance).slice(1);
      return {
        p,
        path: taxiCorridor(position, route),
        firstEntry: Infinity,
      };
    });
    const junctions = [];
    const sequencingActive = routes.some(({ p }) => p.trafficSequence);
    const conflicts = new Map<string, Set<string>>();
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
        if (sequencingActive) {
          if (!conflicts.has(a.p.id)) conflicts.set(a.p.id, new Set());
          if (!conflicts.has(b.p.id)) conflicts.set(b.p.id, new Set());
          conflicts.get(a.p.id)!.add(b.p.id);
          conflicts.get(b.p.id)!.add(a.p.id);
        }
      }
    }
    const order = sequencingActive
      ? sequencePriority(routes, conflicts)
      : undefined;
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
            (order ? order.get(a.p.id)! - order.get(b.p.id)! : 0) ||
            intersectionOrder(a, b);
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
    pushbackBlocked,
    ...sequencing,
    heldJunction,
  };
}
