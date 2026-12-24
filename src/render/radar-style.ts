// Reference-style north-up scope with physical range rings, true bearings,
// and actual simulated track data. CSS pixels are never shown as distances.
const METRES_PER_NM = 1852,
  FEET_PER_METRE = 3.280839895,
  KNOTS_PER_MPS = 3600 / METRES_PER_NM;
export const scopeInk = {
  back: '#06101a',
  edge: '#ba9a54',
  secondary: '#6b603f',
  ring: '#24495d',
  bezel: '#2f6680',
  digits: '#6099b4',
  target: '#59d3f5',
  transferred: '#7c96a8',
  transferredDetail: '#67859a',
  label: '#dbe9f3',
  selected: '#a8edff',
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
export function trackMetrics(a) {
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
export function radarRangeNm(pixelsPerMetre, compact) {
  const nm = [0.0625, 0.125, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64];
  return (
    nm.find((x) => x * METRES_PER_NM * pixelsPerMetre >= (compact ? 21 : 29)) ??
    64
  );
}
export function drawScopeGrid(g, w, h, { sx, sz }, compact) {
  const line = (x, y, a, b, c) => {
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
  g.lineWidth = 0.7;
  for (
    let i = Math.max(1, Math.ceil(minR / radius));
    i <= Math.floor(maxR / radius);
    i++
  ) {
    g.strokeStyle = scopeInk.ring;
    g.beginPath();
    g.arc(cx, cy, radius * i, 0, Math.PI * 2);
    g.stroke();
  }
  g.strokeStyle = scopeInk.ring;
  g.strokeRect(2.5, 2.5, w - 5, h - 5);
  if (cx > 4 && cx < w - 4 && cy > 4 && cy < h - 4) {
    line(cx - 3, cy, cx + 3, cy, scopeInk.digits);
    line(cx, cy - 3, cx, cy + 3, scopeInk.digits);
    const inset = 3,
      tickStep = compact ? 30 : 10,
      labelStep = compact ? 90 : 30;
    const last = [];
    g.font = '600 7px monospace';
    for (let bearing = 0; bearing < 360; bearing += tickStep) {
      const a = (bearing * Math.PI) / 180,
        dx = Math.sin(a),
        dy = -Math.cos(a);
      const end = Math.min(
        Math.abs(dx) < 1e-5
          ? Infinity
          : ((dx > 0 ? w - inset : inset) - cx) / dx,
        Math.abs(dy) < 1e-5
          ? Infinity
          : ((dy > 0 ? h - inset : inset) - cy) / dy,
      );
      const x = cx + end * dx,
        y = cy + end * dy,
        major = bearing % labelStep === 0,
        len = major ? 6 : 3;
      line(
        x,
        y,
        x - dx * len,
        y - dy * len,
        major ? scopeInk.bezel : scopeInk.ring,
      );
      if (!major) continue;
      const tx = Math.max(5, Math.min(w - 17, x - dx * 11 - 6)),
        ty = Math.max(11, Math.min(h - 5, y - dy * 12 + 2));
      if (
        last.some(([px, py]) => Math.abs(px - tx) < 17 && Math.abs(py - ty) < 9)
      )
        continue;
      last.push([tx, ty]);
      g.fillStyle = scopeInk.digits;
      g.fillText(String(bearing).padStart(3, '0'), tx, ty);
    }
  }
  g.font = '700 8px monospace';
  g.fillStyle = scopeInk.digits;
  const txt = String(step) + ' NM / RING',
    txtW = g.measureText(txt).width;
  g.fillStyle = scopeInk.back;
  g.fillRect(w - txtW - 7, h - 14, txtW + 3, 10);
  g.fillStyle = scopeInk.digits;
  g.fillText(txt, w - txtW - 6, h - 6);
  g.lineWidth = 1;
  return { x: w - txtW - 7, y: h - 14, w: txtW + 3, h: 10 };
}
