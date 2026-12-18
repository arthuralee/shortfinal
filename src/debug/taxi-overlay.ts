import type { Point } from '../game/types.ts';
import { sfoTaxiPaths } from '../game/sfo.ts';
import {
  SFO_TAXI_LABELS,
  SFO_TAXI_PAVEMENT,
} from '../render/terrain/sfo-pavement.ts';

interface Projection {
  sx: (x: number) => number;
  sz: (z: number) => number;
}
export interface WorldBounds {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
}

const sfoRoutes = sfoTaxiPaths();

function trace(
  g: CanvasRenderingContext2D,
  path: number[][],
  { sx, sz }: Projection,
) {
  const [[x, z], ...points] = path;
  g.moveTo(sx(x), sz(z));
  for (const [px, pz] of points) g.lineTo(sx(px), sz(pz));
}

export function drawTaxiOverlay(
  g: CanvasRenderingContext2D,
  projection: Projection,
  labels = false,
) {
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  for (const surface of SFO_TAXI_PAVEMENT) {
    for (const ring of surface) {
      trace(g, ring, projection);
      g.closePath();
    }
  }
  g.fillStyle = '#f2bc4a38';
  g.fill('evenodd');
  g.strokeStyle = '#152131';
  g.lineWidth = 2.2;
  g.stroke();
  g.strokeStyle = '#ffce77';
  g.lineWidth = 1;
  g.stroke();

  g.beginPath();
  for (const path of sfoRoutes as Point[][]) trace(g, path, projection);
  g.lineWidth = 3.5;
  g.strokeStyle = '#14202be0';
  g.stroke();
  g.setLineDash([6, 3]);
  g.lineWidth = 1.7;
  g.strokeStyle = '#82f0db';
  g.stroke();

  if (labels) {
    g.setLineDash([]);
    g.font = '600 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#fff0c9';
    g.strokeStyle = '#14202b';
    g.lineWidth = 3;
    for (const [name, x, z] of SFO_TAXI_LABELS) {
      g.strokeText(name, projection.sx(x), projection.sz(z));
      g.fillText(name, projection.sx(x), projection.sz(z));
    }
  }
  g.restore();
}
