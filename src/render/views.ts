import { towerLens } from './tower-optics.ts';
import type { Aircraft, Point, Shift } from '../simulation/types.ts';
import type { Conditions } from '../environment/conditions.ts';
import type { WorldPoint } from './types.ts';

interface TowerCamera {
  pan: number;
  zoom: number;
  tilt?: number;
  tags?: boolean;
}
import { sceneryFor, type AirportScenery } from './scenery.ts';
import type { Mission } from '../scenarios/scenario.ts';
import { drawAircraft } from './aircraft-art.ts';
import { size, poly, line } from './canvas-view.ts';
export { layoutScopeLabel, radar } from './radar-view.ts';
const frac = (x: number) => x - Math.floor(x),
  rng = (x: number) => frac(Math.sin(x * 778.1) * 43758.545);
const dot = (
  g: CanvasRenderingContext2D,
  p: Point | null,
  r: number,
  f: string,
) => {
  if (!p) return;
  g.fillStyle = f;
  g.beginPath();
  g.arc(p[0], p[1], r, 0, 6.29);
  g.fill();
};
const rect = (
  a: number,
  b: number,
  c: number,
  d: number,
  y = 0,
): WorldPoint[] => [
  [a, y, b],
  [c, y, b],
  [c, y, d],
  [a, y, d],
];
export function cab(
  canvas: HTMLCanvasElement,
  shift: Shift,
  selected: string | null,
  camera: TowerCamera,
  mission: Mission,
  conditions: Conditions,
) {
  const scenery = sceneryFor(mission.airport);
  return renderCab(canvas, shift, selected, camera, {
    view: mission.airport.view,
    field: scenery.field,
    conditions,
  });
}

export function renderCab(
  canvas: HTMLCanvasElement,
  s: Shift,
  selected: string | null,
  cam: TowerCamera,
  {
    view,
    field,
    conditions,
    isVisible = (aircraft) => aircraft.phase !== 'parked',
  }: {
    view: { x: number; z: number; height: number };
    field: AirportScenery['field'];
    conditions: Conditions;
    isVisible?: (aircraft: Aircraft) => boolean;
  },
) {
  const [g, w, h] = size(canvas);
  if (!w || !h) return;
  const hx = cam.pan,
    co = Math.cos(hx),
    si = Math.sin(hx),
    { height, z: dist, x: origin } = view,
    lens = towerLens(w, h, false),
    f = lens.focal * cam.zoom,
    horizon = lens.cy + f * Math.tan(cam.tilt || 0);
  function p(x: number, y: number, z: number): Point | null {
    const ax = x - origin,
      az = dist - z,
      d = az * co + ax * si;
    if (d < 35) return null;
    return [
      w / 2 + ((ax * co - az * si) * f) / d,
      horizon + ((height - y) * f) / d,
    ];
  }
  const depth = (x: number, y: number, z: number) =>
    (dist - z) * co + (x - origin) * si;
  const proj = (pts: WorldPoint[]) => pts.map((v) => p(...v));
  const shape = (pts: WorldPoint[], fill?: string, stroke?: string) =>
    poly(g, proj(pts), fill, stroke);
  const L = (pts: WorldPoint[], col: string, width?: number) =>
    line(g, proj(pts), col, width);
  const dawn = g.createLinearGradient(0, 0, 0, horizon + 35);
  const light = conditions.daylight,
    cast = conditions.cloud;
  const blue = light * (1 - cast);
  const rgb = (red: number, green: number, blue: number) =>
    'rgb(' + red + ',' + green + ',' + blue + ')';
  dawn.addColorStop(
    0,
    rgb(
      14 + light * 101 - blue * 55,
      25 + light * 106,
      48 + light * 97 + blue * 41,
    ),
  );
  dawn.addColorStop(
    1,
    rgb(
      40 + light * 151 + conditions.twilight * (1 - cast) * 120,
      52 + light * 152,
      77 + light * 137,
    ),
  );
  g.fillStyle = dawn;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 70; i++) {
    const x = rng(i + 3) * w,
      y = horizon * 0.18 + rng(i + 204) * horizon * 0.76,
      ww = 12 + rng(i + 810) * w * 0.27;
    g.fillStyle = 'rgba(230,213,208,' + (0.03 + rng(i + 24) * 0.105) + ')';
    g.fillRect(x, y, ww, 0.4 + rng(i + 45) * 1.3);
  }
  for (let tier = 0; tier < 3; tier++) {
    const pts: Point[] = [[0, horizon + 7]];
    for (let i = 0; i <= 90; i++) {
      const a = i / 90;
      const v =
        Math.sin(a * 13 + tier + 0.9 + hx) * 5 +
        Math.sin(a * 45 + hx * 5) * 2 +
        rng(i + tier * 95) * 4;
      pts.push([a * w, horizon + 4 + tier * 4 - v * (3 - tier)]);
    }
    pts.push([w, h]);
    pts.push([0, h]);
    poly(g, pts, ['#786d7a', '#4a5664', '#2a3946'][tier]);
  }
  field({ g, shape, L, dot, p, horizon, w, h });
  g.fillStyle = 'rgba(5,14,34,' + (1 - light) * 0.73 + ')';
  g.fillRect(0, horizon, w, h);
  const veil = g.createLinearGradient(0, horizon - 40, 0, horizon + 170);
  veil.addColorStop(0, 'rgba(169,183,195,0)');
  veil.addColorStop(0.24, 'rgba(169,183,195,' + cast * light * 0.7 + ')');
  veil.addColorStop(1, 'rgba(169,183,195,0)');
  g.fillStyle = veil;
  g.fillRect(0, 0, w, h);
  for (const a of Object.values(s.planes).sort(
    (a, b) => depth(b.x, b.y, b.z) - depth(a.x, a.y, a.z),
  )) {
    if (!isVisible(a) || (a.phase === 'departed' && a.y < 1)) continue;
    const { x, y, z } = a;
    g.globalAlpha = Math.exp(
      -Math.pow((depth(x, y, z) * 1.65) / conditions.visibility, 2),
    );
    drawAircraft(g, a, {
      project: p,
      depth,
      polygon: (pts: (Point | null)[], col: string) => poly(g, pts, col),
      dot: (xy: Point | null, r: number, col: string) => dot(g, xy, r, col),
      time: s.t,
    });
    g.globalAlpha = 1;
    if (
      (cam.tags || selected === a.id) &&
      !['departed', 'parked'].includes(a.phase)
    ) {
      const v = p(x, y + 18, z);
      if (v && v[0] > 6 && v[0] < w - 65 && v[1] > 12) {
        g.font = '600 10px monospace';
        const col = selected === a.id ? '#f5c178' : '#afe7e4';
        g.fillStyle = '#142329df';
        g.fillRect(v[0] - 2, v[1] - 13, 98, 15);
        g.fillStyle = col;
        g.fillText(a.callsign ?? a.id, v[0] + 3, v[1] - 2);
        line(
          g,
          [
            [v[0], v[1] + 2],
            [v[0], v[1] + 8],
          ],
          col,
        );
      }
    }
  }
  const falloff = g.createLinearGradient(0, h * 0.63, 0, h);
  falloff.addColorStop(0, '#101e2100');
  falloff.addColorStop(1, '#101e2194');
  g.fillStyle = falloff;
  g.fillRect(0, h * 0.63, w, h * 0.37);

  return { w, h, heading: hx, focal: f, cy: horizon };
}
export function inspectAircraft(
  canvas: HTMLCanvasElement,
  a: Pick<Aircraft, 'appearance' | 'airframe' | 'type'> &
    Partial<Pick<Aircraft, 'motion'>>,
  heading = -0.4,
) {
  const [g, w, h] = size(canvas);
  if (!a || !w || !h) return;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#162733');
  sky.addColorStop(1, '#25383e');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let y = h * 0.56; y < h; y += 18)
    line(
      g,
      [
        [0, y],
        [w, y],
      ],
      '#526b693f',
    );
  const scale = Math.min(w / 82, h / 45),
    project = (x, y, z) => [
      w * 0.5 + x * scale,
      h * 0.58 + (z * 0.56 - y * 0.83) * scale,
    ];
  drawAircraft(
    g,
    { ...a, x: 0, y: 0, z: 0, heading, phase: 'gate' },
    {
      project,
      depth: (_x: number, y: number, z: number) => -z - y * 0.42,
      polygon: (pts: (Point | null)[], col: string) => poly(g, pts, col),
      dot: (xy: Point | null, r: number, col: string) => dot(g, xy, r, col),
      time: 0,
    },
  );
}
