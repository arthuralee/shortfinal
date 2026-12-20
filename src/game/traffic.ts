import type { createAirportGeometry } from '../airports/geometry.ts';
import type { Mission } from './scenario.ts';
import type { Aircraft, Motion, Point, Shift } from './types.ts';
import { airframeFor } from './fleet.ts';
import { newRecording } from './replay.ts';
import {
  GATE_WAIT,
  GLIDESLOPE,
  MIN_SEPARATION,
  SURFACE_SPACING,
  TAXI_SPEED,
} from './aircraft-dynamics.ts';

export const onGround = (p: { phase: string; motion?: Pick<Motion, 'y'> }) =>
  p.motion?.y <= 4 && !['final', 'parked', 'departed'].includes(p.phase);

function pathNearPoints(path: Point[], points: Point[]) {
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

export function createTraffic(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const { airport, fleet, seeds: source, approach: APPROACH } = mission;
  const { directions, taxi } = airport;
  const { lane, localToWorld, worldToLocal, tracedFeed } = geometry;
  const groundDepartures = new Map(
    [...mission.groundRoutes].map(([id, paths]) => {
      const r = lane(mission.assignments.get(id));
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
      return [id, { spawnArea, parkedAt, reverse, legs }] as const;
    }),
  );

  function sync(p: Aircraft) {
    const r = lane(p.rwy),
      q = p.motion;
    p.x = r.x + r.ux * q.x - r.uz * q.z;
    p.z = r.z + r.uz * q.x + r.ux * q.z;
    p.y = q.y;
    p.heading = q.heading + Math.atan2(r.uz, r.ux);
    p.spd = q.spd;
    p.groundSpeed = q.groundSpeed;
  }
  const strip = (id: string, rwy: string, due: number) => {
    const f = fleet[id];
    return {
      ...f,
      id,
      rwy,
      due,
      strip: [f.type, f.arrival ? f.from : f.to, rwy]
        .filter(Boolean)
        .join(' · '),
    };
  };
  function plane(
    id: string,
    rwy: string,
    due: number,
    slot = -1,
    spawnedAt = due,
  ): Aircraft {
    const f = fleet[id],
      r = lane(rwy),
      distance = mission.checkIn,
      departure = r.routes?.entry,
      ground = groundDepartures.get(id);
    const airframe = f.airframe ?? airframeFor(f.type);
    const atGate = !!ground?.reverse.length;
    const [x, z] =
      ground?.parkedAt ??
      (f.arrival
        ? [r.threshold + distance, 0]
        : (departure?.queue[slot] ??
          departure?.feed.at(-1) ?? [r.entry, r.side * taxi.hold]));
    const next =
      ground?.reverse[0] ??
      ground?.legs[0].points[0] ??
      (slot >= 0
        ? (departure?.queue[slot - 1] ?? departure?.feed[0])
        : departure?.line[0]);
    const perf = {
      approach: APPROACH,
      rotation: airframe === 'narrow' ? 71 : 77,
      takeoffAccel: 3.3,
      brake: 1.9,
      taxi: TAXI_SPEED,
      climb: 9,
    };
    const p: Aircraft = {
      id,
      rwy,
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      spd: 0,
      groundSpeed: 0,
      kind: f.arrival ? 'landing' : 'departure',
      phase: f.arrival
        ? 'final'
        : atGate
          ? 'gate'
          : ground
            ? 'taxiIn'
            : 'holding',
      controller: ground ? 'ground' : 'tower',
      pushbackAt: atGate ? spawnedAt + GATE_WAIT : undefined,
      ...strip(id, rwy, due),
      airframe,
      clear: null,
      departureSlot: departure && !f.arrival ? slot : undefined,
      motion: {
        x,
        z,
        y: f.arrival ? distance * GLIDESLOPE : 0,
        heading:
          !f.arrival && next
            ? Math.atan2(next[1] - z, next[0] - x) + (atGate ? Math.PI : 0)
            : directions[rwy].taxiIn
              ? (-r.side * Math.PI) / 2
              : Math.PI,
        spd: f.arrival ? APPROACH : 0,
        groundSpeed: 0,
        route: [],
        perf,
      },
    };
    if (ground && !atGate) continueGroundTaxi(p, 0);
    sync(p);
    return p;
  }
  function fresh(): Shift {
    const shift: Shift = {
      airport: airport.code,
      mode: mission.id,
      recording: newRecording(mission.id),
      t: 0,
      shiftDuration: mission.duration,
      rollingBoard: mission.rollingBoard,
      scheduleDate: mission.date,
      clockStart: mission.start,
      schedule: source.map((x) => strip(...x)),
      planes: {},
      queue: source,
      events: [],
      score: 0,
      moved: 0,
      conflicts: 0,
      activeConflict: false,
      finished: false,
      total: source.length,
    };
    admitTraffic(shift);
    return shift;
  }
  function admitTraffic(s: Shift) {
    const checkIns: Aircraft[] = [];
    if (!s.queue.length) return checkIns;
    s.queue = s.queue.filter((seed) => {
      const [id, rwy, due] = seed;
      if (due > s.t) return true;
      if (groundDepartures.has(id)) {
        if (groundStartBlocked(s.planes, id)) return true;
        s.planes[id] = plane(...seed, -1, s.t);
        return false;
      }
      const r = lane(rwy),
        movesToHold = directions[rwy].taxiIn;
      const waiting = Object.values(s.planes).filter(
        (o) =>
          o.rwy === rwy &&
          ['holding', 'lineupwait', 'taxiIn', 'turning'].includes(o.phase),
      );
      const slot =
        r.routes && !fleet[id].arrival
          ? Math.max(
              movesToHold ? -1 : -2,
              ...waiting.map((o) => o.departureSlot ?? -1),
            ) + 1
          : -1;
      if (r.routes && slot >= r.routes.entry.queue.length) return true;
      // A single untraced hold has no queue geometry beyond its stop line.
      if (!fleet[id].arrival && !r.routes && !movesToHold && waiting.length)
        return true;
      const p = plane(...seed, slot);
      if (!p.arrival) {
        if (r.routes && movesToHold) {
          p.phase = 'taxiIn';
          p.motion.route = tracedFeed(r, slot);
        } else if (!r.routes && movesToHold) {
          p.phase = 'taxiIn';
          p.motion.z =
            r.side *
            Math.max(
              taxi.queue,
              ...waiting.map((o) => Math.abs(o.motion.z) + 100),
            );
          p.motion.route = [[r.entry, taxi.hold * r.side]];
          sync(p);
        }
      }
      if (
        !p.arrival &&
        Object.values(s.planes).some(
          (o) =>
            onGround(o) && Math.hypot(o.x - p.x, o.z - p.z) < MIN_SEPARATION,
        )
      )
        return true;
      s.planes[p.id] = p;
      if (p.phase !== 'taxiIn') checkIns.push(p);
      return false;
    });
    return checkIns;
  }
  // Reserve a gate's pushback merge before spawning. Position-only checks let
  // an approaching taxi aircraft and a newly pushing aircraft stop each other
  // indefinitely where their paths meet. Test the actual remaining taxi leg,
  // not the assigned runway or airport-specific stand names.
  function firstTaxiPath(id: string): Point[] {
    const route = groundDepartures.get(id);
    const r = lane(mission.assignments.get(id));
    return [
      route.spawnArea.at(-1),
      ...route.legs[0].points.map((p) => localToWorld(r, p)),
    ];
  }
  function groundStartBlocked(planes: Shift['planes'], id: string) {
    const route = groundDepartures.get(id);
    if (!route) return false;
    const stand = fleet[id].departureStand;
    return Object.values(planes).some((p) => {
      if (!onGround(p)) return false;
      const pushing = p.phase === 'gate' || p.phase === 'pushing';
      if (
        (stand && fleet[p.id]?.departureStand === stand && pushing) ||
        route.spawnArea.some(
          ([x, z]) => Math.hypot(p.x - x, p.z - z) < SURFACE_SPACING,
        )
      )
        return true;
      if (!stand) return false;
      // An aircraft already admitted to the apron has priority over new
      // pushbacks that would obstruct its remaining taxi leg.
      const r = lane(p.rwy);
      const otherRoute = groundDepartures.get(p.id);
      if (pushing && otherRoute)
        return (
          pathNearPoints(firstTaxiPath(p.id), route.spawnArea) ||
          pathNearPoints(firstTaxiPath(id), otherRoute.spawnArea)
        );
      if (['taxiIn', 'crossing', 'taxi', 'exiting'].includes(p.phase))
        return pathNearPoints(
          [
            [p.x, p.z],
            ...p.motion.route.map((point) => localToWorld(r, point)),
          ],
          route.spawnArea,
        );
      return false;
    });
  }
  function continueGroundTaxi(p: Aircraft, index: number) {
    const leg = groundDepartures.get(p.id)?.legs[index];
    if (!leg) return false;
    p.groundLeg = index;
    p.phase = leg.runway ? 'holdingCross' : 'taxiIn';
    if (!leg.runway) p.motion.route = [...leg.points];
    return true;
  }

  return { fresh, admitTraffic, continueGroundTaxi, groundDepartures, sync };
}
