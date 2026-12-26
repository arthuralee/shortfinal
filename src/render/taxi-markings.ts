import type { Airport } from '../airports/types.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Point } from '../simulation/types.ts';
import { GroundPaint, reciprocal } from './ground-paint.ts';

const yellow = 0xffcc32;
export const distance = (a: Point, b: Point) =>
  Math.hypot(b[0] - a[0], b[1] - a[1]);

export function axes(origin: Point, target: Point) {
  const length = distance(origin, target);
  const dx = (target[0] - origin[0]) / length,
    dz = (target[1] - origin[1]) / length;
  const point = (along: number, right = 0): Point => [
    origin[0] + along * dx - right * dz,
    origin[1] + along * dz + right * dx,
  ];
  return { origin, dx, dz, point };
}

export type HoldMark = ReturnType<typeof axes> & {
  runway: string;
  legend: string;
  taxiway?: string;
};

export function taxiLayout(
  airport: Airport,
  scenery: Record<string, Point[]> = {},
) {
  const geometry = createAirportGeometry(airport);
  const holds: HoldMark[] = [];
  const ground = airport.ground;
  const paths = geometry.taxiPaths();
  function hold(runway: string, at: Point, next: Point, taxiway?: string) {
    if (
      distance(at, next) < 0.01 ||
      holds.some(
        (h) =>
          geometry.samePavement(h.runway, runway) && distance(h.origin, at) < 5,
      )
    )
      return;
    const lane = geometry.lane(runway);
    const axis = axes(at, next);
    const other = reciprocal(runway);
    const labels = other ? [runway, other] : [runway];
    if (axis.dz * lane.ux - axis.dx * lane.uz < 0) labels.reverse();
    const legend = labels.map((label) => label.replace(/^0/, '')).join('–');
    holds.push({ ...axis, runway, taxiway, legend });
  }
  function crossing(runway: string, points: Point[], name?: string) {
    hold(runway, points[0], points[1], name);
    hold(runway, points.at(-1)!, points.at(-2)!, name);
  }
  for (const runway of Object.keys(airport.directions)) {
    const lane = geometry.lane(runway);
    const world = (p: Point) => geometry.localToWorld(lane, p);
    const routes = lane.routes;
    if (!routes) continue;
    for (const [name, entry] of [
      [routes.entry.name, routes.entry],
      ...Object.entries(routes.alternateEntries ?? {}),
    ] as const) {
      const last = entry.feed.at(-1) ?? entry.queue[0];
      if (last && entry.line[0])
        hold(
          runway,
          world(last),
          world(entry.line[0]),
          name ?? ground?.queueTaxiways?.[runway],
        );
    }
    for (const exit of geometry.tracedExits[runway]) {
      let end = exit.exit.at(-1)!;
      for (const leg of exit.crossings) {
        crossing(leg.runway, [end, ...leg.points].map(world), exit.name);
        end = leg.after.at(-1) ?? leg.points.at(-1)!;
      }
    }
  }
  for (const [id, route] of Object.entries(ground?.segments ?? {})) {
    paths.push(route);
    const runway = ground?.crossings?.[id];
    if (runway) crossing(runway, route, ground?.taxiways?.[id]?.[0]);
  }
  function addSceneryLines() {
    for (const [name, path] of Object.entries(scenery)) {
      paths.push(path);
      for (const id of Object.keys(airport.directions)) {
        const lane = geometry.protectedArea(id);
        if (
          !path
            .slice(1)
            .some((p, i) =>
              geometry.segmentThrough(lane, path[i], p, lane.halfWidth),
            )
        )
          continue;
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1],
            b = path[i];
          const part = geometry.segmentThrough(lane, a, b, lane.clear);
          if (!part) continue;
          const interpolate = (t: number): Point => [
            a[0] + (b[0] - a[0]) * t,
            a[1] + (b[1] - a[1]) * t,
          ];
          if (part.near > 0) hold(id, interpolate(part.near), b, name);
          if (part.far < 1) hold(id, interpolate(part.far), a, name);
        }
      }
    }
  }
  addSceneryLines();
  return { paths, holds };
}

// Round bends within a metre of the aircraft trace, preserving route endpoints.
export function roundedPath(path: Point[]) {
  const result = [path[0]];
  for (let i = 1; i + 1 < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      c = path[i + 1];
    const back = distance(a, b),
      ahead = distance(b, c);
    if (!back || !ahead) continue;
    const reach = Math.min(back * 0.4, ahead * 0.4, 8);
    const u = axes(b, a),
      v = axes(b, c);
    const bend = Math.hypot(u.dx + v.dx, u.dz + v.dz);
    if (bend < 0.05) {
      result.push(b);
      continue;
    }
    const radius = Math.min(reach, 4 / bend);
    for (let step = 0; step <= 4; step++) {
      const t = step / 4;
      const start = (1 - t) ** 2 * radius,
        end = t * t * radius;
      result.push([
        b[0] + u.dx * start + v.dx * end,
        b[1] + u.dz * start + v.dz * end,
      ]);
    }
  }
  result.push(path.at(-1)!);
  return result;
}

export function paintTaxiways(paths: Point[][], holds: HoldMark[]) {
  const wear = new GroundPaint(),
    paint = new GroundPaint();
  const seen = new Set<string>();
  for (const path of paths) {
    const key = JSON.stringify(path),
      reverse = JSON.stringify(path.toReversed());
    if (seen.has(key) || seen.has(reverse)) continue;
    seen.add(key);
    const curve = roundedPath(path);
    wear.band(curve, 0x2d2c2d, [
      [-7, 0],
      [-3.6, 0.22],
      [-1.6, 0.09],
      [1.6, 0.09],
      [3.6, 0.22],
      [7, 0],
    ]);
    wear.stripe(curve, 0x231f1b, 0.86, 0.84);
    paint.stripe(curve, yellow, 0.41);
  }
  for (const { point } of holds) {
    // Double solid bars on the holding side, dashed pair toward the runway.
    wear.stripe([point(0, -11), point(0, 11)], 0x231f1b, 3.3, 0.92);
    for (const d of [-1.05, -0.35])
      paint.stripe([point(d, -10.8), point(d, 10.8)], yellow, 0.34);
    for (const d of [0.35, 1.05])
      for (let x = -10.8; x < 10.7; x += 1.8)
        paint.stripe([point(d, x), point(d, x + 1.05)], yellow, 0.34);
    for (const side of [-1, 1]) {
      for (let along = -6; along >= -30; along -= 6)
        paint.stripe(
          [point(along, side * 0.65), point(along + 3, side * 0.65)],
          yellow,
          0.22,
        );
    }
  }
  return [
    wear.mesh('Taxi tire wear and paint backing', 0.08, 1.6),
    paint.mesh('Taxi guidance and hold bars', 0.09, 1.7),
  ];
}
