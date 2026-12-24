import type { LabelBox } from './scenery.ts';
import type { Aircraft } from '../simulation/types.ts';

// Reference-style north-up scope with physical range rings, true bearings,
// and actual simulated track data. CSS pixels are never shown as distances.
export const METRES_PER_NM = 1852;
const FEET_PER_METRE = 3.280839895;
const KNOTS_PER_MPS = 3600 / METRES_PER_NM;
export const scopeInk = {
  back: '#060a0a',
  edge: '#b3a87f',
  secondary: '#736e58',
  ring: '#394542',
  bezel: '#788983',
  digits: '#aebbb3',
  target: '#267aca',
  transferred: '#7c96a8',
  transferredDetail: '#67859a',
  label: '#a4fcb0',
  selected: '#ffdb70',
  alert: '#ff9b83',
  destination: '#ffda65',
};
const airbornePhases = new Set(['final', 'airborne', 'goaround', 'departed']);
const movingGroundPhases = new Set([
  'rolling',
  'crossing',
  'pushing',
  'exiting',
  'vacated',
  'taxi',
  'turning',
  'taxiIn',
]);
export function trackMetrics(
  a: Pick<Aircraft, 'y' | 'phase' | 'spd' | 'groundSpeed'>,
) {
  const y = Math.max(0, Number.isFinite(a.y) ? a.y : 0);
  const airborne = y >= 3 || airbornePhases.has(a.phase);
  const usingFlightSpeed = airborne || a.phase === 'rolling';
  const speed = Math.max(0, (usingFlightSpeed ? a.spd : a.groundSpeed) ?? 0);
  const knots = String(Math.round(speed * KNOTS_PER_MPS)).padStart(2, '0');
  const altitude = String(Math.round(y * FEET_PER_METRE)).padStart(3, '0');
  return {
    speed,
    text: airborne
      ? altitude + 'FT ' + knots + 'KT'
      : movingGroundPhases.has(a.phase) && speed >= 0.26
        ? 'GND ' + knots + 'KT'
        : 'GND',
  };
}
export function radarRangeNm(pixelsPerMetre: number, compact: boolean) {
  const nm = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];
  return (
    nm.find((x) => x * METRES_PER_NM * pixelsPerMetre >= (compact ? 21 : 29)) ??
    64
  );
}
export function drawScopeGrid(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  { sx, sz }: { sx(x: number): number; sz(z: number): number },
  compact: boolean,
  chartLabels: LabelBox[] = [],
) {
  const line = (x: number, y: number, a: number, b: number, c: string) => {
    g.strokeStyle = c;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(a, b);
    g.stroke();
  };
  const cx = sx(0),
    cy = sz(0),
    ppm = sx(1) - cx;
  const step = radarRangeNm(ppm, compact),
    radius = step * METRES_PER_NM * ppm;
  const minR = Math.hypot(Math.max(0, -cx, cx - w), Math.max(0, -cy, cy - h));
  const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
  g.lineWidth = 0.65;
  g.strokeStyle = scopeInk.ring;
  for (
    let i = Math.max(1, Math.ceil(minR / radius));
    i <= Math.floor(maxR / radius);
    i++
  ) {
    g.beginPath();
    g.arc(cx, cy, radius * i, 0, Math.PI * 2);
    g.stroke();
  }
  const rangeText = step + ' NM / RING';
  g.font = '700 9px monospace';
  const textWidth = g.measureText(rangeText).width;
  const legend = { x: w - textWidth - 9, y: h - 17, w: textWidth + 5, h: 13 };
  const xMin = 4,
    xMax = w - 4,
    yMin = 4,
    yMax = h - 4;
  const originInside =
    cx > xMin + 22 && cx < xMax - 22 && cy > yMin + 16 && cy < yMax - 16;
  // When panned off the airport, keep a north-up bearing scale around the view.
  const ox = originInside ? cx : w / 2;
  const oy = originInside ? cy : h / 2;
  const tickStep = compact ? 30 : 10;
  const labelStep = compact ? 90 : 30;
  const labelWidth = Math.max(15, g.measureText('000').width);
  g.font = '600 9px monospace';
  for (let bearing = 0; bearing < 360; bearing += tickStep) {
    const radians = (bearing * Math.PI) / 180;
    const dx = Math.sin(radians);
    const dy = -Math.cos(radians);
    const reach = Math.min(
      Math.abs(dx) < 1e-5 ? Infinity : ((dx > 0 ? xMax : xMin) - ox) / dx,
      Math.abs(dy) < 1e-5 ? Infinity : ((dy > 0 ? yMax : yMin) - oy) / dy,
    );
    const x = ox + reach * dx;
    const y = oy + reach * dy;
    const major = bearing % labelStep === 0;
    const length = major ? 5 : 2.5;
    line(x, y, x - dx * length, y - dy * length, scopeInk.bezel);
    if (!major) continue;
    const tx = Math.max(
      5,
      Math.min(w - 5 - labelWidth, x - dx * 15 - labelWidth / 2),
    );
    let ty = Math.max(13, Math.min(h - 4, y - dy * 12 + 3));
    if (
      tx + labelWidth + 3 > legend.x &&
      ty > legend.y &&
      ty - 9 < legend.y + legend.h
    ) {
      ty = Math.max(13, legend.y - 2);
    }
    const top = ty - 9;
    if (
      chartLabels.some(
        (box) =>
          tx < box.x + box.w + 3 &&
          tx + labelWidth + 3 > box.x &&
          top < box.y + box.h &&
          ty > box.y,
      )
    )
      continue;
    chartLabels.push({ x: tx, y: top, w: labelWidth, h: 9 });
    g.fillStyle = scopeInk.digits;
    g.fillText(String(bearing).padStart(3, '0'), tx, ty);
  }
  g.font = '700 9px monospace';
  g.fillStyle = scopeInk.back;
  g.fillRect(legend.x, legend.y, legend.w, legend.h);
  g.fillStyle = scopeInk.digits;
  g.fillText(rangeText, legend.x + 2, legend.y + 10);
  g.lineWidth = 1;
  return legend;
}
