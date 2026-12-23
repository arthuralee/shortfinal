import { flightIdentity } from '../aircraft/identity.ts';
import type { Aircraft, Point, Shift } from '../simulation/types.ts';
import type { Mission } from '../scenarios/scenario.ts';
import { sceneryFor, type AirportScenery, type LabelBox } from './scenery.ts';
import { radarProjection } from './view-math.ts';
import { radarBackground } from './radar-background.ts';
import { scopeInk, trackMetrics } from './radar-style.ts';
import {
  isSurfaceTarget,
  surfaceMap,
  type RadarMode,
} from './surface-radar.ts';
import { size, poly, line } from './canvas-view.ts';

// A label may flip sides near the edge, but its measured box and leader
// remain tied to the marker's actual projected position.
export function layoutScopeLabel(
  x: number,
  y: number,
  tw: number,
  w: number,
  h: number,
  occupied: LabelBox[] = [],
  bh = 14,
  chartLabels: LabelBox[] = [],
) {
  const margin = 2,
    pad = 3,
    bw = Math.ceil(tw) + 2 * pad,
    gap = 8;
  if (bw + 2 * margin > w || bh + 2 * margin > h) return null;
  const boxAt = (left: number, top: number) => {
    const bx = Math.max(margin, Math.min(w - bw - margin, left)),
      by = Math.max(margin, Math.min(h - bh - margin, top));
    return { x: bx, y: by, w: bw, h: bh };
  };
  const meets = (a: LabelBox, b: LabelBox) =>
    a.x < b.x + b.w + 2 &&
    a.x + a.w + 2 > b.x &&
    a.y < b.y + b.h + 2 &&
    a.y + a.h + 2 > b.y;
  const right = x + gap,
    left = x - gap - bw,
    above = y - gap - bh,
    below = y + gap;
  const bars = [
    boxAt(right, above),
    boxAt(left, above),
    boxAt(right, below),
    boxAt(left, below),
    boxAt(x - bw / 2, above),
    boxAt(x - bw / 2, below),
    boxAt(right, y - bh / 2),
    boxAt(left, y - bh / 2),
  ];
  const avoidMarker = { x: x - 4, y: y - 4, w: 8, h: 8 };
  let fallback: LabelBox | null = null;
  for (const q of bars) {
    if (meets(q, avoidMarker) || occupied.some((o) => meets(q, o))) continue;
    if (!chartLabels.some((o) => meets(q, o))) return q;
    fallback ??= q;
  }
  return fallback;
}
export function radar(
  canvas: HTMLCanvasElement,
  shift: Shift,
  selected: string | null,
  view: Parameters<typeof radarProjection>[3],
  mission: Mission,
  mode: RadarMode = 'air',
  taxiPreview?: readonly Point[],
) {
  const surface = mode === 'surface' ? surfaceMap(mission.airport) : undefined;
  return renderRadar(
    canvas,
    shift,
    selected,
    view,
    surface?.bounds ?? mission.bounds,
    surface ?? sceneryFor(mission.airport),
    surface,
    taxiPreview,
  );
}

export function renderRadar(
  canvas: HTMLCanvasElement,
  s: Shift,
  selected: string | null,
  view: Parameters<typeof radarProjection>[3],
  bounds: Mission['bounds'],
  scenery: Pick<AirportScenery, 'radar' | 'radarTerrain'>,
  surface?: ReturnType<typeof surfaceMap>,
  taxiPreview?: readonly Point[],
) {
  const [g, w, h] = size(canvas);
  if (!w || !h) return;
  const projection = radarProjection(w, h, bounds, view);
  const compact = w < 220 || h < 105;
  const legend = radarBackground(canvas, g, w, h, projection, scenery);
  const aircraft = selected && s.planes[selected];
  if (surface && aircraft && isSurfaceTarget(aircraft)) {
    // Keep live routes below the names already painted into the cached chart.
    g.save();
    g.beginPath();
    g.rect(0, 0, w, h);
    for (const box of legend.chartLabels) g.rect(box.x, box.y, box.w, box.h);
    g.clip('evenodd');
    surface.route(g, projection, aircraft, taxiPreview);
    g.restore();
  }
  const traffic = Object.values(s.planes).filter(
    surface
      ? isSurfaceTarget
      : ({ phase }) => !['departed', 'parked'].includes(phase),
  );
  const markers = drawScopeTracks(g, projection, w, h, traffic, selected);
  drawTrackLabels(g, markers, legend, w, h, compact);
}
function drawScopeTracks(
  g: CanvasRenderingContext2D,
  { sx, sz }: ReturnType<typeof radarProjection>,
  w: number,
  h: number,
  traffic: Aircraft[],
  selected: string | null,
) {
  const ink = scopeInk;
  const markers = [];
  for (const a of traffic) {
    const x = sx(a.x),
      y = sz(a.z);
    if (x < 0 || x > w || y < 0 || y > h) continue;
    const active = selected === a.id,
      alert = a.phase === 'runwaystop';
    const c = alert ? ink.alert : active ? ink.selected : ink.target;
    const r = active ? 3.5 : 2.6,
      metrics = trackMetrics(a);
    poly(
      g,
      [
        [x, y - r],
        [x + r, y],
        [x, y + r],
        [x - r, y],
      ],
      active ? null : c,
      c,
    );
    if (active)
      poly(
        g,
        [
          [x - 6, y - 6],
          [x + 6, y - 6],
          [x + 6, y + 6],
          [x - 6, y + 6],
        ],
        null,
        c,
      );
    if (metrics.speed >= 0.26 && Number.isFinite(a.heading)) {
      const vx = sx(a.x + Math.cos(a.heading) * metrics.speed * 20) - x;
      const vy = sz(a.z + Math.sin(a.heading) * metrics.speed * 20) - y;
      const d = Math.hypot(vx, vy) || 1,
        visible = Math.min(46, d);
      line(
        g,
        [
          [x, y],
          [x + (vx / d) * visible, y + (vy / d) * visible],
        ],
        c,
        0.9,
      );
    }
    markers.push({
      x,
      y,
      c,
      active,
      alert,
      label: a.stripIdent ?? flightIdentity(a.id, a).stripIdent,
      detail: metrics.text,
    });
  }
  return markers;
}
function drawTrackLabels(
  g: CanvasRenderingContext2D,
  markers: ReturnType<typeof drawScopeTracks>,
  legend: LabelBox & { chartLabels: LabelBox[] },
  w: number,
  h: number,
  compact: boolean,
) {
  const ink = scopeInk;
  markers.sort(
    (a, b) =>
      Number(b.alert) * 2 +
      Number(b.active) -
      (Number(a.alert) * 2 + Number(a.active)),
  );
  const placed: LabelBox[] = [legend];
  for (const a of markers) {
    const label = a.label,
      detail = !compact || a.active || a.alert ? a.detail : '';
    const font =
      (a.active || a.alert ? '700' : '600') +
      ' ' +
      (compact ? 9 : 10) +
      'px monospace';
    g.font = font;
    let tw = g.measureText(label).width;
    if (detail) {
      g.font = '600 8px monospace';
      tw = Math.max(tw, g.measureText(detail).width);
    }
    const neighbors = markers
      .filter((p) => p !== a)
      .map((p) => ({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 }));
    const opts = [...placed, ...neighbors];
    let showDetail = !!detail,
      q = layoutScopeLabel(
        a.x,
        a.y,
        tw,
        w,
        h,
        opts,
        showDetail ? 23 : 13,
        legend.chartLabels,
      );
    if (!q && showDetail) {
      g.font = font;
      q = layoutScopeLabel(
        a.x,
        a.y,
        g.measureText(label).width,
        w,
        h,
        opts,
        13,
        legend.chartLabels,
      );
      showDetail = false;
    }
    if (!q) continue;
    placed.push(q);
    const ex = Math.max(q.x, Math.min(q.x + q.w, a.x)),
      ey = Math.max(q.y, Math.min(q.y + q.h, a.y));
    const dx = ex - a.x,
      dy = ey - a.y,
      n = Math.hypot(dx, dy) || 1;
    line(
      g,
      [
        [a.x + (dx / n) * 4, a.y + (dy / n) * 4],
        [ex, ey],
      ],
      a.c,
      0.8,
    );
    g.fillStyle = ink.back;
    g.fillRect(q.x, q.y, q.w, q.h);
    g.font = font;
    g.fillStyle = a.alert ? a.c : ink.dim;
    g.fillText(label, q.x + 3, q.y + 10);
    if (showDetail) {
      g.font = '600 8px monospace';
      g.fillStyle = a.active ? a.c : '#96b5ca';
      g.fillText(detail, q.x + 3, q.y + 19);
    }
  }
}
