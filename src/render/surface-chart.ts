import type { AirportScenery, SurfaceView } from './scenery.ts';
import type { runwayDiagram } from './runway-diagram.ts';

type Diagram = ReturnType<typeof runwayDiagram>;

export const surfaceInk = {
  back: '#10313b',
  apron: '#2c4851',
  building: '#1b3038',
  taxiway: '#526972',
  runway: '#07151f',
  edge: '#80949d',
  label: '#edf6ff',
  taxiLabel: '#829ba1',
  taxiLabelNear: '#98afb3',
  instrument: '#cce7ef',
};

function paintArea(
  { g, project }: SurfaceView,
  rings: number[][][],
  fill: string,
) {
  g.beginPath();
  for (const ring of rings) {
    g.moveTo(...project(ring[0][0], ring[0][1]));
    for (const [x, z] of ring) g.lineTo(...project(x, z));
    g.closePath();
  }
  g.fillStyle = fill;
  g.fill('evenodd');
}

export function drawPavement(view: SurfaceView, scenery: AirportScenery) {
  const chart = scenery.surface;
  if (!chart) return;
  for (const rings of chart.aprons) paintArea(view, rings, surfaceInk.apron);
  for (const { footprint, holes } of scenery.buildings ?? [])
    paintArea(view, [footprint, ...(holes ?? [])], surfaceInk.building);
  for (const rings of chart.taxiways)
    paintArea(view, rings, surfaceInk.taxiway);
}

export function drawSurfaceLabels(
  { g, project, scale, w, h, chartLabels }: SurfaceView,
  runways: Diagram,
  labels: [string, number, number][],
) {
  const placed: { x: number; y: number; half: number; text: string }[] = [];
  const near = scale > 0.12;
  const size = near ? 11 : 10;
  const taxiColor = near ? surfaceInk.taxiLabelNear : surfaceInk.taxiLabel;
  g.save();
  g.font = '700 ' + size + 'px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 3;
  g.strokeStyle = surfaceInk.runway;
  function label(text: string, x: number, y: number, taxi = false) {
    const spacing = taxi && text.length > 1 && scale < 0.12 ? 14 : 3;
    const half = Math.ceil(text.length * size * 0.31);
    if (
      !text ||
      x < half + 2 ||
      x > w - half - 2 ||
      y < size / 2 + 2 ||
      y > h - size / 2 - 2 ||
      chartLabels?.some(
        (box) =>
          x + half > box.x &&
          x - half < box.x + box.w &&
          y + size / 2 > box.y &&
          y - size / 2 < box.y + box.h,
      )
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
    g.fillStyle = taxi ? taxiColor : surfaceInk.label;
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
    const start = project(...a),
      end = project(...b);
    const dx = end[0] - start[0],
      dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    runwayEnd(left, ...start, -dx / length, -dy / length);
    runwayEnd(right, ...end, dx / length, dy / length);
  }
  g.lineWidth = 1;
  g.strokeStyle = surfaceInk.runway + '80';
  for (const [name, x, z] of labels) {
    label(name, ...project(x, z), true);
  }
  g.restore();
}

export function surfaceInstruments(
  w: number,
  h: number,
  scale: number,
  rotation: number,
) {
  const barLimit = Math.min(100, w * 0.23);
  const limit = barLimit / scale;
  const power = 10 ** Math.floor(Math.log10(limit));
  const metres =
    ([5, 2, 1].find((value) => value * power <= limit) ?? 1) * power;
  const length = metres * scale;
  const text = `${metres} m`;
  const bar = { x: 12, y: h - 27, w: Math.max(length, text.length * 6), h: 20 };
  const compass = { x: w - 41, y: 7, w: 34, h: 38 };
  return {
    bar,
    compass,
    draw(g: CanvasRenderingContext2D) {
      g.save();
      g.strokeStyle = g.fillStyle = surfaceInk.instrument;
      g.lineWidth = 1;
      g.font = '700 10px monospace';
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      const { x, y } = bar;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + 6);
      g.lineTo(x + length, y + 6);
      g.lineTo(x + length, y);
      g.moveTo(x + length / 2, y + 6);
      g.lineTo(x + length / 2, y + 3);
      g.stroke();
      g.fillText(text, x, y + bar.h);

      const cx = compass.x + compass.w / 2;
      const cy = compass.y + 27;
      const northX = Math.sin(rotation);
      const northY = -Math.cos(rotation);
      const tipX = cx + northX * 10;
      const tipY = cy + northY * 10;
      g.beginPath();
      g.moveTo(cx - northX * 8, cy - northY * 8);
      g.lineTo(tipX, tipY);
      g.lineTo(tipX - northX * 5 + northY * 4, tipY - northY * 5 - northX * 4);
      g.moveTo(tipX, tipY);
      g.lineTo(tipX - northX * 5 - northY * 4, tipY - northY * 5 + northX * 4);
      g.stroke();
      g.textAlign = 'center';
      g.fillText('N', tipX + northX * 5, tipY + northY * 5);
      g.restore();
    },
  };
}
