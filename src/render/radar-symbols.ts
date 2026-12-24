import type { Aircraft, Point } from '../simulation/types.ts';
import type { TrackScan } from './track-history.ts';
import type { radarProjection } from './view-math.ts';

type Projection = ReturnType<typeof radarProjection>;

export function groundTag(aircraft: Aircraft) {
  const place = aircraft.arrival ? aircraft.arrivalGate?.gate : aircraft.to;
  return [aircraft.type, place].filter(Boolean).join(' ');
}

const airframe: Point[] = [
  [6, 0],
  [4, -1],
  [1, -1],
  [-2, -5],
  [-3, -5],
  [-2, -1],
  [-4, -1],
  [-6, -2],
  [-5, 0],
  [-6, 2],
  [-4, 1],
  [-2, 1],
  [-3, 5],
  [-2, 5],
  [1, 1],
  [4, 1],
];

export function surfaceSymbol(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  heading: number,
  color: string,
) {
  g.save();
  g.translate(x, y);
  g.rotate(heading);
  g.beginPath();
  for (const [u, v] of airframe) g.lineTo(u, v);
  g.closePath();
  // Stroke first so the outline doesn't consume the one-pixel wingtips.
  g.lineJoin = 'round';
  g.lineWidth = 2.5;
  g.strokeStyle = '#041118';
  g.stroke();
  g.fillStyle = color;
  g.fill();
  g.restore();
}

const trail = ['#619eec', '#4a7acc', '#395c9e', '#2b4775', '#1f3256'];
export function drawHistory(
  g: CanvasRenderingContext2D,
  projection: Projection,
  scans: readonly TrackScan[],
  traffic: readonly Aircraft[],
) {
  for (const plane of traffic) {
    const [x, y] = projection.project(plane.x, plane.z);
    for (let i = 0; i < scans.length; i++) {
      const point = scans[i].positions.get(plane.id);
      if (!point) break;
      const [u, v] = projection.project(...point);
      if (Math.hypot(x - u, y - v) < 4) continue;
      g.fillStyle = trail[i];
      g.fillRect(u - 1.5, v - 1.5, 3, 3);
    }
  }
}
