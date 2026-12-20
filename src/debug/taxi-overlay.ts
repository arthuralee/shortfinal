import type { Point } from '../simulation/types.ts';

interface Projection {
  sx: (x: number) => number;
  sz: (z: number) => number;
}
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
  routes: Point[][],
  pavement: number[][][][],
  labels: [string, number, number][],
) {
  g.save();
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  for (const surface of pavement) {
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
  for (const path of routes) trace(g, path, projection);
  g.lineWidth = 3.5;
  g.strokeStyle = '#14202be0';
  g.stroke();
  g.setLineDash([6, 3]);
  g.lineWidth = 1.7;
  g.strokeStyle = '#82f0db';
  g.stroke();

  if (labels.length) {
    g.setLineDash([]);
    g.font = '600 11px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#fff0c9';
    g.strokeStyle = '#14202b';
    g.lineWidth = 3;
    for (const [name, x, z] of labels) {
      g.strokeText(name, projection.sx(x), projection.sz(z));
      g.fillText(name, projection.sx(x), projection.sz(z));
    }
  }
  g.restore();
}
