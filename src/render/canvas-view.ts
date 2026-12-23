import type { Point } from '../simulation/types.ts';

export function size(
  c: HTMLCanvasElement,
): [CanvasRenderingContext2D, number, number] {
  const d = Math.min(2, devicePixelRatio || 1),
    w = c.clientWidth,
    h = c.clientHeight;
  if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
    c.width = Math.round(w * d);
    c.height = Math.round(h * d);
  }
  const g = c.getContext('2d')!;
  g.setTransform(d, 0, 0, d, 0, 0);
  return [g, w, h];
}
export const poly = (
  g: CanvasRenderingContext2D,
  pts: (Point | null)[],
  fill?: string | null,
  stroke?: string,
) => {
  if (!pts.length || !pts.every((p) => p !== null)) return;
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const p of pts.slice(1)) g.lineTo(...p);
  g.closePath();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.stroke();
  }
};
export const line = (
  g: CanvasRenderingContext2D,
  pts: (Point | null)[],
  stroke: string,
  width = 1,
) => {
  if (!pts.length || !pts.every((p) => p !== null)) return;
  g.beginPath();
  g.moveTo(...pts[0]);
  for (const p of pts.slice(1)) g.lineTo(...p);
  g.strokeStyle = stroke;
  g.lineWidth = width;
  g.stroke();
  g.lineWidth = 1;
};
