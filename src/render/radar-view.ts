import { flightIdentity } from '../aircraft/identity.ts';
import { hasLivePosition } from '../simulation/movement/snapshot.ts';
import type {
  Aircraft,
  ControlMode,
  TaxiPreview,
  Shift,
} from '../simulation/types.ts';
import type { Mission } from '../scenarios/scenario.ts';
import { sceneryFor, type LabelBox } from './scenery.ts';
import { radarProjection } from './view-math.ts';
import { radarBackground } from './radar-background.ts';
import { scopeInk, trackMetrics } from './radar-style.ts';
import { drawHistory, groundTag, surfaceSymbol } from './radar-symbols.ts';
import type { TrackScan } from './track-history.ts';
import {
  isSurfaceTarget,
  surfaceMap,
  type RadarMode,
  type RadarDestination,
} from './surface-radar.ts';
import { size, poly, line } from './canvas-view.ts';

// Leave room around the initial approach sector for departures and turns.
export function airBounds({ xMin, xMax, zMin, zMax }: Mission['bounds']) {
  const dx = (xMax - xMin) / 2,
    dz = (zMax - zMin) / 2;
  return { xMin: xMin - dx, xMax: xMax + dx, zMin: zMin - dz, zMax: zMax + dz };
}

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
    pad = 2,
    bw = Math.ceil(tw) + 2 * pad,
    gap = 6;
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
  let fewestCovered = Infinity;
  for (const q of bars) {
    if (meets(q, avoidMarker) || occupied.some((o) => meets(q, o))) continue;
    let covered = 0;
    for (const name of chartLabels) {
      if (meets(q, name) && ++covered >= fewestCovered) break;
    }
    if (!covered) return q;
    if (covered < fewestCovered) {
      fallback = q;
      fewestCovered = covered;
    }
  }
  return fallback;
}
export interface RadarHit {
  id: string;
  x: number;
  y: number;
  box?: LabelBox;
}

export function pickRadarTarget(
  hits: readonly RadarHit[],
  x: number,
  y: number,
) {
  let nearest = 12;
  let id: string | null = null;
  for (const hit of hits) {
    const b = hit.box;
    if (b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)
      return hit.id;
    const d = Math.hypot(hit.x - x, hit.y - y);
    if (d < nearest) {
      nearest = d;
      id = hit.id;
    }
  }
  return id;
}

export function radar(
  canvas: HTMLCanvasElement,
  s: Shift,
  selected: string | null,
  view: Parameters<typeof radarProjection>[3],
  mission: Mission,
  mode: RadarMode = 'air',
  taxiPreview?: TaxiPreview,
  history: readonly TrackScan[] = [],
): RadarHit[] {
  const [g, w, h] = size(canvas);
  if (!w || !h) return [];
  const surface = mode === 'surface' ? surfaceMap(mission.airport) : undefined;
  const scenery = surface ?? sceneryFor(mission.airport);
  const projection = radarProjection(
    w,
    h,
    surface?.bounds ?? airBounds(mission.bounds),
    view,
  );
  const compact = w < 220 || h < 105;
  const legend = radarBackground(canvas, g, w, h, projection, scenery, mode);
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
    (plane) =>
      hasLivePosition(plane) && isSurfaceTarget(plane) === (mode === 'surface'),
  );
  if (!surface && history.length) drawHistory(g, projection, history, traffic);
  const markers = drawScopeTracks(
    g,
    projection,
    w,
    h,
    traffic,
    selected,
    mode,
    s.controlMode,
  );
  const occupied: LabelBox[] = [legend];
  const destination =
    aircraft &&
    (surface || !isSurfaceTarget(aircraft)) &&
    (surface ?? surfaceMap(mission.airport)).destination(aircraft, taxiPreview);
  if (destination) {
    drawDestination(
      g,
      projection,
      destination,
      markers,
      occupied,
      legend.chartLabels,
      w,
      h,
    );
  }
  drawTrackLabels(
    g,
    markers,
    legend.chartLabels,
    occupied,
    w,
    h,
    compact,
    mode,
  );
  return markers;
}

function drawDestination(
  g: CanvasRenderingContext2D,
  { project }: ReturnType<typeof radarProjection>,
  destination: RadarDestination,
  markers: RadarHit[],
  occupied: LabelBox[],
  chart: LabelBox[],
  w: number,
  h: number,
) {
  const { point, label } = destination;
  const [px, py] = project(...point);
  const x = Math.max(8, Math.min(w - 8, px));
  const y = Math.max(8, Math.min(h - 8, py));
  const color = scopeInk.destination;
  if (px !== x || py !== y) {
    const angle = Math.atan2(py - y, px - x);
    const dx = Math.cos(angle),
      dy = Math.sin(angle);
    poly(
      g,
      [
        [x + 7 * dx, y + 7 * dy],
        [x - 5 * dx + 6 * dy, y - 5 * dy - 6 * dx],
        [x - 5 * dx - 6 * dy, y - 5 * dy + 6 * dx],
      ],
      color,
      scopeInk.back,
    );
  } else {
    g.beginPath();
    g.arc(x, y, 6, 0, 2 * Math.PI);
    g.lineWidth = 4;
    g.strokeStyle = scopeInk.back;
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = color;
    g.stroke();
    g.lineWidth = 1;
  }
  g.font = 'bold 10px monospace';
  const neighbors = markers.map((p) => ({
    x: p.x - 5,
    y: p.y - 5,
    w: 10,
    h: 10,
  }));
  const box = layoutScopeLabel(
    x,
    y,
    g.measureText(label).width,
    w,
    h,
    [...occupied, ...neighbors],
    15,
    chart,
  );
  occupied.push({ x: x - 6, y: y - 6, w: 12, h: 12 });
  if (!box) return;
  occupied.push(box);
  g.fillStyle = color;
  g.fillRect(box.x, box.y, box.w, box.h);
  g.fillStyle = scopeInk.back;
  g.fillText(label, box.x + 3, box.y + 11);
}

function isTransferred(a: Aircraft, mode: ControlMode) {
  if (a.phase === 'departed') return true;
  if (a.controller === 'ramp') return !!a.arrival;
  if (mode === 'ground') return a.controller === 'tower';
  return mode === 'tower' && !!a.groundHandoff;
}

function drawScopeTracks(
  g: CanvasRenderingContext2D,
  { project, rotation }: ReturnType<typeof radarProjection>,
  w: number,
  h: number,
  traffic: Aircraft[],
  selected: string | null,
  scope: RadarMode,
  mode: ControlMode = 'tower',
) {
  const ink = scopeInk;
  const markers: (RadarHit & {
    active: boolean;
    alert: boolean;
    dimmed: boolean;
    c: string;
    label: string;
    detail: string;
  })[] = [];
  for (const a of traffic) {
    const [x, y] = project(a.x, a.z);
    if (x < 0 || x > w || y < 0 || y > h) continue;
    const active = selected === a.id,
      alert = a.phase === 'runwaystop';
    const dimmed = !alert && isTransferred(a, mode);
    const ground = scope === 'surface';
    const c = dimmed
      ? ink.transferred
      : alert
        ? ink.alert
        : active
          ? ink.selected
          : ink.label;
    const highlight = active || alert || dimmed;
    if (ground && Number.isFinite(a.heading)) {
      surfaceSymbol(g, x, y, a.heading + rotation, highlight ? c : '#ffffff');
    } else {
      g.beginPath();
      g.arc(x, y, 3.6, 0, Math.PI * 2);
      g.fillStyle = dimmed ? '#496177' : ink.target;
      g.fill();
      g.fillStyle = highlight ? c : '#dcffff';
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    if (active) {
      g.beginPath();
      g.arc(x, y, 7, 0, Math.PI * 2);
      g.strokeStyle = c;
      g.lineWidth = 1.2;
      g.stroke();
      g.lineWidth = 1;
    }
    markers.push({
      id: a.id,
      x,
      y,
      c,
      active,
      alert,
      dimmed,
      label: a.stripIdent ?? flightIdentity(a.id, a).stripIdent,
      detail: ground ? groundTag(a) : trackMetrics(a).text,
    });
  }
  return markers;
}
function drawTrackLabels(
  g: CanvasRenderingContext2D,
  markers: ReturnType<typeof drawScopeTracks>,
  chartLabels: LabelBox[],
  placed: LabelBox[],
  w: number,
  h: number,
  compact: boolean,
  scope: RadarMode,
) {
  const priority = (a: (typeof markers)[number]) =>
    a.alert ? 3 : a.active ? 2 : a.dimmed ? 0 : 1;
  markers.sort((a, b) => priority(b) - priority(a));
  for (const a of markers) {
    const label = a.label,
      detail = !compact || a.active || a.alert ? a.detail : '';
    const font =
      (a.active || a.alert ? '700' : '600') +
      ' ' +
      (compact ? 9 : scope === 'air' ? 12 : 10.5) +
      'px monospace';
    const detailFont =
      scope === 'air' ? '600 10px monospace' : '600 9px monospace';
    g.font = font;
    let tw = g.measureText(label).width;
    if (detail) {
      g.font = detailFont;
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
        showDetail ? (scope === 'air' ? 26 : 22) : 14,
        chartLabels,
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
        chartLabels,
      );
      showDetail = false;
    }
    if (!q) continue;
    a.box = q;
    placed.push(q);
    paintTrackLabel(g, a, q, scope, font, showDetail ? detailFont : null);
  }
}

function paintTrackLabel(
  g: CanvasRenderingContext2D,
  a: ReturnType<typeof drawScopeTracks>[number],
  q: LabelBox,
  scope: RadarMode,
  font: string,
  detailFont: string | null,
) {
  const ink = scopeInk;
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
    0.9,
  );
  g.font = font;
  g.fillStyle = a.c;
  const top = q.y + (scope === 'air' ? 11 : 10);
  const text = (value: string, y: number) => {
    g.strokeStyle = scope === 'air' ? ink.back : '#0c2026';
    g.lineWidth = 2.5;
    g.strokeText(value, q.x + 2, y);
    g.lineWidth = 1;
    g.fillText(value, q.x + 2, y);
  };
  text(a.label, top);
  if (detailFont) {
    g.font = detailFont;
    if (a.dimmed) g.fillStyle = ink.transferredDetail;
    else if (scope === 'surface' && !a.active && !a.alert)
      g.fillStyle = '#79da98';
    text(a.detail, top + (scope === 'air' ? 12 : 10));
  }
}
