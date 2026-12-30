import { equipment, liveries, resolveAppearance } from '../aircraft/catalog.ts';
import type { WorldPoint } from './types.ts';
import type { Point, Aircraft } from '../simulation/types.ts';
import { aircraftMesh } from './aircraft-mesh.ts';
export { aircraftMesh };
function paintName(appearance?: import('../aircraft/catalog.ts').Appearance) {
  const paint = appearance && resolveAppearance(appearance);
  if (!paint) return 'NEUTRAL';
  if (paint.livery) return liveries[paint.livery].scheme;
  return equipment[paint.equipment].embedded?.operator ?? 'NEUTRAL';
}
type Model = Pick<
  Aircraft,
  'x' | 'y' | 'z' | 'heading' | 'airframe' | 'appearance'
> &
  Partial<Pick<Aircraft, 'motion' | 'id' | 'callsign'>> & { phase: string };
type Drawing = {
  project(...point: WorldPoint): Point | null;
  depth(...point: WorldPoint): number;
  polygon(points: (Point | null)[], color: string): void;
  dot(
    point: Point | null,
    radius: number,
    color: string | CanvasGradient,
  ): void;
  time: number;
};
export function drawAircraft(
  g: CanvasRenderingContext2D,
  plane: Model,
  { project, depth, polygon, dot, time }: Drawing,
) {
  const carrier = paintName(plane.appearance);
  const mesh = aircraftMesh(carrier, plane.airframe),
    c = Math.cos(plane.heading),
    s = Math.sin(plane.heading);
  const lean = plane.y > 40 && plane.phase === 'goaround' ? 0.08 : 0;
  const lift =
    plane.phase === 'final'
      ? 0.016
      : plane.y > 2 && ['rolling', 'airborne', 'departed'].includes(plane.phase)
        ? 0.082
        : 0;
  const dimensions = plane.motion?.perf;
  const longitudinal = dimensions ? dimensions.length / mesh.length : 1;
  const lateral = dimensions ? dimensions.wingspan / mesh.span : 1;
  const point = ([f, r, u]: number[]): WorldPoint => {
    f *= longitudinal;
    r *= lateral;
    return [
      plane.x + f * c - r * s,
      plane.y + u + f * lift + r * lean,
      plane.z + f * s + r * c,
    ];
  };
  const p = (v: WorldPoint) => project(...point(v)),
    distance = (v: WorldPoint) => depth(...point(v));
  const center = p([0, 0, 3]),
    nose = p(mesh.nose);
  if (!center || !nose) return;
  if (plane.y < 70)
    polygon(
      mesh.shadow.map((v) => {
        const [x, , z] = point(v);
        return project(x + 1.2 + plane.y * 0.34, 0.24, z - 2 - plane.y * 0.16);
      }),
      plane.y < 15 ? '#111d2860' : '#1525332b',
    );
  const ordered = mesh.faces
    .map(({ pts, color, layer }) => ({
      pts: pts.map(p),
      color,
      d:
        pts.reduce((acc, v) => acc + distance(v), 0) / pts.length -
        layer * 0.013,
    }))
    .sort((a, b) => b.d - a.d);
  for (const f of ordered) polygon(f.pts, f.color);
  const port = distance([0, -2, 3]),
    starboard = distance([0, 2, 3]);
  const label = mesh.labels[port < starboard ? 0 : 1];
  if (label.word && Math.abs(port - starboard) > 0.75) {
    const a = p(label.from),
      b = p(label.to);
    if (a && b && Math.hypot(b[0] - a[0], b[1] - a[1]) > 21) {
      const [from, to] = a[0] < b[0] ? [a, b] : [b, a];
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      g.save();
      g.translate(...from);
      g.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
      g.font = '700 ' + Math.max(4, len * 0.23) + 'px system-ui';
      g.fillStyle = label.color;
      g.fillText(label.word, 0, 0, len);
      g.restore();
    }
  }
  if (plane.y < 15) {
    for (const v of [
      [9, 0, 0],
      [-2.6, -2.1, 0],
      [-2.6, 2.1, 0],
    ]) {
      const xy = p(v as WorldPoint);
      if (xy)
        dot(
          xy,
          Math.max(
            0.4,
            Math.min(
              1.35,
              Math.hypot(nose[0] - center[0], nose[1] - center[1]) * 0.035,
            ),
          ),
          '#202531',
        );
    }
  }
  if (!['gate', 'parked'].includes(plane.phase)) {
    const tip = mesh.tip;
    dot(p([tip[0], -tip[1], tip[2]]), 0.85, '#ff685a');
    dot(p(tip), 0.85, '#78ffcf');
    if (time % 1.1 < 0.15) {
      dot(p(tip), 1.45, '#fff8e3');
      dot(p(mesh.beacon), 1.15, '#fe6a56');
    }
    if (['final', 'rolling'].includes(plane.phase)) {
      const glow = g.createRadialGradient(...nose, 0, ...nose, 8);
      glow.addColorStop(0, '#fff2bde1');
      glow.addColorStop(1, '#fff0aa00');
      dot(nose, 8, glow);
      dot(nose, 1.3, '#fff9df');
    }
  }
}
