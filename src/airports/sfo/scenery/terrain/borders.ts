import type { Airport } from '../../../types.ts';
import type { Point } from '../../../../simulation/types.ts';
import { GroundPaint } from '../../../../render/ground-paint.ts';
import { axes, distance } from '../../../../render/taxi-markings.ts';
import { performanceFor } from '../../../../aircraft/performance.ts';
import { parking } from '../ramp-layout.ts';
import { SFO_TAXI_PAVEMENT, SFO_APRON_PAVEMENT } from './sfo-pavement.ts';
import { SFO_SERVICE_APRON } from './sfo-service-apron.ts';

// Only edges spanning the site's north/south coordinate can change parity.
function contains(pavement: number[][][][]) {
  const rows = new Map<number, number[][]>();
  const band = (z: number) => Math.floor(z / 40);
  for (const polygon of pavement)
    for (const ring of polygon) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i],
          [bx, bz] = ring[(i + 1) % ring.length];
        const edge = [ax, az, bx, bz];
        for (
          let row = band(Math.min(az, bz));
          row <= band(Math.max(az, bz));
          row++
        ) {
          const list = rows.get(row) ?? [];
          list.push(edge);
          rows.set(row, list);
        }
      }
    }
  return ([x, z]: Point) => {
    let hit = false;
    for (const edge of rows.get(band(z)) ?? []) {
      if (
        edge[1] > z !== edge[3] > z &&
        x <
          edge[0] + ((edge[2] - edge[0]) * (z - edge[1])) / (edge[3] - edge[1])
      )
        hit = !hit;
    }
    return hit;
  };
}

function runwayBuffer(airport: Airport, margin: number) {
  const strips = Object.values(airport.pavements).map(
    ({ start, end, width = 45 }) => {
      const { dx, dz } = axes(start, end),
        length = distance(start, end);
      return ([x, z]: Point) => {
        const u = x - start[0],
          v = z - start[1],
          along = u * dx + v * dz;
        return (
          along >= -margin &&
          along <= length + margin &&
          Math.abs(v * dx - u * dz) < width / 2 + margin
        );
      };
    },
  );
  return (site: Point) => strips.some((onStrip) => onStrip(site));
}

export function exposedEdges(airport: Airport) {
  const onApron = contains([...SFO_APRON_PAVEMENT, ...SFO_SERVICE_APRON]);
  const onRunway = runwayBuffer(airport, 2);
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
        if (onRunway(mid) || onApron(mid)) {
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

export function signSite(airport: Airport) {
  const taxi = contains(SFO_TAXI_PAVEMENT);
  const apron = contains([...SFO_APRON_PAVEMENT, ...SFO_SERVICE_APRON]);
  const runway = runwayBuffer(airport, 5);
  return (site: Point) => !runway(site) && !apron(site) && !taxi(site);
}
