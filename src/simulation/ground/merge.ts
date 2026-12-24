import type { Point } from '../types.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';

const LOOKAHEAD = 3 * SURFACE_SPACING;
const RADIUS = SURFACE_SPACING - 1e-6;
const RADIUS_SQUARED = RADIUS ** 2;

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };
type Segment = Bounds & {
  start: Point;
  end: Point;
  ux: number;
  uz: number;
  length: number;
  distance: number;
};
type Corridor = Bounds & { start: Point; segments: Segment[] };

export function pathPrefix(
  start: Point,
  waypoints: readonly Point[],
  distance: number,
) {
  const points = [start];
  let from = start;
  for (const point of waypoints) {
    const dx = point[0] - from[0];
    const dz = point[1] - from[1];
    const length = Math.hypot(dx, dz);
    if (length > distance) {
      points.push([
        from[0] + (dx * distance) / length,
        from[1] + (dz * distance) / length,
      ]);
      break;
    }
    points.push(point);
    distance -= length;
    from = point;
  }
  return points;
}

export function taxiCorridor(
  start: Point,
  waypoints: Iterable<Point>,
): Corridor {
  const segments: Segment[] = [];
  let [minX, minZ] = start;
  let [maxX, maxZ] = start;
  let distance = 0;
  let from = start;
  for (const point of waypoints) {
    const [x, z] = from;
    const dx = point[0] - x;
    const dz = point[1] - z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const segment = {
      start: from,
      end: point,
      ux: dx / length,
      uz: dz / length,
      length,
      distance,
      minX: Math.min(x, point[0]),
      maxX: Math.max(x, point[0]),
      minZ: Math.min(z, point[1]),
      maxZ: Math.max(z, point[1]),
    };
    segments.push(segment);
    minX = Math.min(minX, segment.minX);
    maxX = Math.max(maxX, segment.maxX);
    minZ = Math.min(minZ, segment.minZ);
    maxZ = Math.max(maxZ, segment.maxZ);
    distance += length;
    from = point;
  }
  return { start, segments, minX, maxX, minZ, maxZ };
}

export function opposingCorridors(a: Corridor, b: Corridor) {
  if (!boundsOverlap(a, b)) return false;
  return a.segments.some((x) =>
    b.segments.some((y) => {
      if (!boundsOverlap(x, y) || x.ux * y.ux + x.uz * y.uz > -0.99999)
        return false;
      const dx = y.end[0] - x.start[0];
      const dz = y.end[1] - x.start[1];
      const length = dx * x.ux + dz * x.uz;
      return (
        Math.abs(dx * x.uz - dz * x.ux) < 1 &&
        Math.min(x.length, length + y.length) - Math.max(0, length) > 1
      );
    }),
  );
}

function boundsOverlap(a: Bounds, b: Bounds) {
  return (
    a.minX - b.maxX < SURFACE_SPACING &&
    b.minX - a.maxX < SURFACE_SPACING &&
    a.minZ - b.maxZ < SURFACE_SPACING &&
    b.minZ - a.maxZ < SURFACE_SPACING
  );
}

function diskEntry(segment: Segment, [x, z]: Point) {
  const dx = x - segment.start[0];
  const dz = z - segment.start[1];
  const along = dx * segment.ux + dz * segment.uz;
  const across = dz * segment.ux - dx * segment.uz;
  const depth = RADIUS_SQUARED - across ** 2;
  if (depth <= 0) return Infinity;
  const extent = Math.sqrt(depth);
  const entry = Math.max(0, along - extent);
  return along + extent > 0 && entry < segment.length ? entry : Infinity;
}

function axisInterval(
  position: number,
  velocity: number,
  min: number,
  max: number,
) {
  if (Math.abs(velocity) < 1e-10)
    return position >= min && position <= max ? [-Infinity, Infinity] : [];
  const a = (min - position) / velocity;
  const b = (max - position) / velocity;
  return [Math.min(a, b), Math.max(a, b)];
}

// The spacing buffer is a rectangle along the segment and a disk at each end.
function segmentEntry(a: Segment, b: Segment) {
  const dx = a.start[0] - b.start[0];
  const dz = a.start[1] - b.start[1];
  const [alongStart, alongEnd] = axisInterval(
    dx * b.ux + dz * b.uz,
    a.ux * b.ux + a.uz * b.uz,
    0,
    b.length,
  );
  const [acrossStart, acrossEnd] = axisInterval(
    dz * b.ux - dx * b.uz,
    a.uz * b.ux - a.ux * b.uz,
    -RADIUS,
    RADIUS,
  );
  const entry = Math.max(0, alongStart ?? Infinity, acrossStart ?? Infinity);
  const exit = Math.min(
    a.length,
    alongEnd ?? -Infinity,
    acrossEnd ?? -Infinity,
  );
  return Math.min(
    entry < exit ? entry : Infinity,
    diskEntry(a, b.start),
    diskEntry(a, b.end),
  );
}

export function findMerge(a: Corridor, b: Corridor) {
  if (!boundsOverlap(a, b)) return;
  // Limit how far ahead each aircraft can claim pavement. Its counterpart's
  // full route determines where it must wait to leave an exit available.
  let aEntry = LOOKAHEAD;
  let bEntry = LOOKAHEAD;
  for (const x of a.segments) {
    if (!boundsOverlap(x, b)) continue;
    for (const y of b.segments) {
      if (x.distance >= aEntry && y.distance >= bEntry) break;
      if (!boundsOverlap(x, y)) continue;
      if (x.distance < aEntry)
        aEntry = Math.min(aEntry, x.distance + segmentEntry(x, y));
      if (y.distance < bEntry)
        bEntry = Math.min(bEntry, y.distance + segmentEntry(y, x));
    }
  }
  if (aEntry < LOOKAHEAD && bEntry < LOOKAHEAD)
    return [aEntry, bEntry] as const;
}

export function corridorClearance([x, z]: Point, path: Corridor) {
  let squared = Infinity;
  for (const segment of path.segments) {
    const dx = x - segment.start[0];
    const dz = z - segment.start[1];
    const along = Math.max(
      0,
      Math.min(segment.length, dx * segment.ux + dz * segment.uz),
    );
    squared = Math.min(
      squared,
      (dx - along * segment.ux) ** 2 + (dz - along * segment.uz) ** 2,
    );
  }
  return squared;
}
