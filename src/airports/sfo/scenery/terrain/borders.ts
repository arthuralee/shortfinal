import type { Airport } from '../../../types.ts';
import type { Point } from '../../../../simulation/types.ts';
import { GroundPaint } from '../../../../render/ground-paint.ts';
import { axes, distance } from '../../../../render/taxi-markings.ts';
import { performanceFor } from '../../../../aircraft/performance.ts';
import { parking } from '../ramp-layout.ts';
import { SFO_TAXI_PAVEMENT, SFO_APRON_PAVEMENT } from './sfo-pavement.ts';
import { SFO_SERVICE_APRON } from './sfo-service-apron.ts';

function inside([x, z]: Point, ring: number[][]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i],
      [bx, bz] = ring[j];
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az))
      hit = !hit;
  }
  return hit;
}

export function exposedEdges(airport: Airport) {
  const aprons = [...SFO_APRON_PAVEMENT, ...SFO_SERVICE_APRON].map(
    ([ring, ...holes]) => {
      const xs = ring.map((p) => p[0]),
        zs = ring.map((p) => p[1]);
      const x0 = Math.min(...xs),
        x1 = Math.max(...xs),
        z0 = Math.min(...zs),
        z1 = Math.max(...zs);
      return (p: Point) =>
        p[0] >= x0 &&
        p[0] <= x1 &&
        p[1] >= z0 &&
        p[1] <= z1 &&
        inside(p, ring) &&
        !holes.some((hole) => inside(p, hole));
    },
  );
  const runways = Object.values(airport.pavements).map(
    ({ start, end, width = 45 }) => {
      const { dx, dz } = axes(start, end);
      const length = distance(start, end);
      return ([x, z]: Point) => {
        const u = x - start[0],
          v = z - start[1];
        const along = u * dx + v * dz;
        return (
          along >= -2 &&
          along <= length + 2 &&
          Math.abs(v * dx - u * dz) < width / 2 + 2
        );
      };
    },
  );
  const edges: Point[][] = [];
  for (const polygon of SFO_TAXI_PAVEMENT) {
    for (const ring of polygon) {
      // The generated GEOS rings have pavement on the left, including holes.
      let path: Point[] = [];
      const points = ring.map(([x, z]): Point => [x, z]);
      for (let i = 0; i < points.length; i++) {
        const a = points[i],
          b = points[(i + 1) % points.length];
        const length = distance(a, b);
        if (!length) continue;
        const mid = axes(a, b).point(length / 2, 1);
        if (
          runways.some((onStrip) => onStrip(mid)) ||
          aprons.some((onApron) => onApron(mid))
        ) {
          path = [];
          continue;
        }
        if (!path.length) {
          edges.push(path);
          path.push(a);
        }
        path.push(b);
      }
    }
  }
  return edges;
}

export function fieldBorders(airport: Airport) {
  const trim = new GroundPaint();
  for (const path of exposedEdges(airport)) {
    trim.band(path, 0x514f4a, [
      [-0.34, 0.9],
      [2.8, 0.91],
      [3.3, 0.72],
      [4.6, 0],
    ]);
    trim.band(path, 0xb0a083, [
      [3.2, 0],
      [3.7, 0.62],
      [5.7, 0],
    ]);
    for (const offset of [-0.91, -0.46])
      trim.stripe(path, 0xefbb43, 0.2, 0.88, offset);
  }
  for (const { start, end, width = 45 } of Object.values(airport.pavements)) {
    for (const side of [-1, 1])
      trim.stripe([start, end], 0x535351, 5.5, 0.74, side * (width / 2 + 2.75));
  }
  return trim.mesh('Pavement edges and shoulders', 0.055, 1.2);
}

export function standMarkings() {
  const marks = new GroundPaint();
  for (const {
    center: [x, z],
    heading,
    type,
  } of parking) {
    const { point } = axes(
      [x, z],
      [x + Math.cos(heading), z + Math.sin(heading)],
    );
    const { length, wingspan } = performanceFor(type);
    const stop = length * 0.38;
    const lead = [point(-length * 0.79), point(stop)];
    const side = wingspan / 2 + 3;
    const envelope = [
      point(-length * 0.58, -side),
      point(0, -side),
      point(stop, -side * 0.45),
      point(stop, side * 0.45),
      point(0, side),
      point(-length * 0.58, side),
    ];
    marks.stripe(envelope, 0xf3e9d8, 0.62, 0.93);
    marks.stripe(envelope, 0xa53c25, 0.32);
    marks.stripe(lead, 0x27251c, 0.61, 0.82);
    marks.stripe(lead, 0xffca32, 0.29);
    for (let i = 0; i < 3; i++) {
      marks.stripe(
        [point(stop - i * 2, -1.4), point(stop - i * 2, 1.4)],
        0xffcb35,
        0.28,
      );
    }
    for (const offset of [-1, 1]) {
      const engine = offset * wingspan * 0.2;
      for (let i = 0; i < 6; i++) {
        const p = point(-1 + i * 0.83, engine + Math.sin(x + i) * 0.62);
        marks.band(
          [p, point(i * 0.88, engine + Math.sin(x + i) * 0.62)],
          0x382f26,
          [
            [-1.6, 0],
            [0, 0.32],
            [1.6, 0],
          ],
        );
      }
    }
  }
  return marks.mesh('Stand lead-ins and equipment limits', 0.069, 1.3);
}
