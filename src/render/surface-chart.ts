import type { AirportScenery, RadarView } from './scenery.ts';
import type { runwayDiagram } from './runway-diagram.ts';

type Diagram = ReturnType<typeof runwayDiagram>;

function paintArea(
  { g, sx, sz }: RadarView,
  rings: number[][][],
  fill: string,
  edge?: string,
) {
  g.beginPath();
  for (const ring of rings) {
    g.moveTo(sx(ring[0][0]), sz(ring[0][1]));
    for (const [x, z] of ring) g.lineTo(sx(x), sz(z));
    g.closePath();
  }
  g.fillStyle = fill;
  g.fill('evenodd');
  if (edge) {
    g.strokeStyle = edge;
    g.lineWidth = 0.7;
    g.stroke();
  }
}

export function drawPavement(view: RadarView, scenery: AirportScenery) {
  const chart = scenery.surface;
  if (!chart) return;
  for (const rings of chart.aprons) paintArea(view, rings, '#192a35');
  for (const { footprint, holes } of scenery.buildings ?? [])
    paintArea(view, [footprint, ...(holes ?? [])], '#334955', '#4c6372');
  for (const rings of chart.taxiways)
    paintArea(view, rings, '#92713d', '#d4aa60');
}

export function drawSurfaceLabels(
  { g, sx, sz, w, h, chartLabels }: RadarView,
  runways: Diagram,
  labels: [string, number, number][],
) {
  const scale = sx(1) - sx(0);
  const placed: { x: number; y: number; half: number; text: string }[] = [];
  const size = scale > 0.12 ? 11 : 10;
  g.save();
  g.font = '700 ' + size + 'px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 3;
  g.strokeStyle = '#06101a';
  function label(text: string, x: number, y: number, taxi = false) {
    const spacing = taxi && text.length > 1 && scale < 0.12 ? 14 : 3;
    const half = Math.ceil(text.length * size * 0.31);
    if (
      !text ||
      x < half + 2 ||
      x > w - half - 2 ||
      y < size / 2 + 2 ||
      y > h - size / 2 - 2
    )
      return;
    if (
      placed.some(
        (p) =>
          (taxi && p.text === text && Math.hypot(x - p.x, y - p.y) < 74) ||
          (Math.abs(p.x - x) < p.half + half + spacing + 1 &&
            Math.abs(p.y - y) < size + spacing),
      )
    )
      return;
    placed.push({ x, y, half, text });
    chartLabels?.push({ x: x - half, y: y - size / 2, w: 2 * half, h: size });
    g.fillStyle = taxi ? '#ffda83' : '#edf6ff';
    g.strokeText(text, x, y);
    g.fillText(text, x, y);
    return true;
  }
  function runwayEnd(
    name: string,
    x: number,
    y: number,
    dx: number,
    dy: number,
  ) {
    if (x < 0 || x > w || y < 0 || y > h) return;
    for (const side of [0, 1, -1, 2, -2]) {
      if (
        label(name, x + dx * 15 - dy * side * 12, y + dy * 10 + dx * side * 10)
      )
        return;
    }
  }
  for (const { a, b, left, right } of runways) {
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    runwayEnd(left, sx(a[0]), sz(a[1]), -dx / length, -dz / length);
    runwayEnd(right, sx(b[0]), sz(b[1]), dx / length, dz / length);
  }
  for (const [name, x, z] of labels) {
    label(name, sx(x), sz(z), true);
  }
  g.restore();
}
