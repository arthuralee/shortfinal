import { append, byId as $, requiredElement } from './dom.ts';
import { pickRadarTarget, radar, type RadarHit } from '../render/radar-view.ts';
import {
  surfaceMap,
  isSurfaceTarget,
  type RadarMode,
} from '../render/surface-radar.ts';
import {
  framePoints,
  onFinal,
  selectedPoints,
  surfacePresets,
} from '../render/radar-focus.ts';
import {
  RADAR_ZOOM,
  clampViewZoom,
  radarProjection,
} from '../render/view-math.ts';
import type { ShiftHost } from '../session/shift-host.ts';
import type { Point, TaxiPreview } from '../simulation/types.ts';
import { bindSurfaceGestures, wheelPixels } from './surface-gestures.ts';

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(n, max));

interface RadarControls {
  host: () => ShiftHost;
  selection: () => string | null;
  select: (id: string | null) => void;
  preview: () => TaxiPreview | undefined;
}

function bindScope(
  mode: RadarMode,
  { host, selection, select, preview }: RadarControls,
) {
  const panel = $(mode + '-panel');
  const scope = requiredElement<HTMLCanvasElement>('canvas', panel);
  const fit = requiredElement<HTMLButtonElement>('.fit', panel);
  const locate = requiredElement<HTMLButtonElement>('.locate', panel);
  const scopeView = { zoom: 1, dx: 0, dy: 0 };
  let hits: RadarHit[] = [];
  const bounds = () =>
    mode === 'surface'
      ? surfaceMap(host().mission.airport).bounds
      : host().mission.bounds;
  scope.title = 'Scroll or pinch to zoom · drag to pan · double-click to reset';
  scope.setAttribute(
    'aria-description',
    'Tap a track or its label to select. Use plus and minus to zoom, arrow keys to pan and zero to reset.',
  );
  let marked: HTMLElement | undefined;
  function mark(button?: HTMLElement) {
    if (marked === button) return;
    marked = button;
    for (const item of panel.querySelectorAll(
      '.scope-tools button:not(.in,.out)',
    ))
      item.setAttribute('aria-pressed', String(item === button));
  }
  function focus(points: Point[], button: HTMLElement, padding = 260) {
    if (!points.length || !scope.clientWidth || !scope.clientHeight) return;
    Object.assign(
      scopeView,
      framePoints(
        scope.clientWidth,
        scope.clientHeight,
        bounds(),
        points,
        padding,
      ),
    );
    mark(button);
  }
  locate.onclick = () => {
    const id = selection(),
      plane = id && host().view.planes[id];
    if (plane)
      focus(
        selectedPoints(host().mission.airport, mode, plane, preview()),
        locate,
        mode === 'air' ? 550 : 160,
      );
  };
  function resetScope() {
    Object.assign(scopeView, { zoom: 1, dx: 0, dy: 0 });
    hits = [];
    mark(fit);
  }
  function limitScope() {
    mark();
    const m = 0.25 + scopeView.zoom * 0.5;
    scopeView.dx = clamp(scopeView.dx, -m, m);
    scopeView.dy = clamp(scopeView.dy, -m, m);
  }
  function zoomScope(scale: number, x = 0, y = 0) {
    const zoom = clampViewZoom(scopeView.zoom * scale, RADAR_ZOOM),
      ratio = zoom / scopeView.zoom;
    scopeView.dx = x + (scopeView.dx - x) * ratio;
    scopeView.dy = y + (scopeView.dy - y) * ratio;
    scopeView.zoom = zoom;
    limitScope();
  }
  scope.addEventListener(
    'wheel',
    (e) => {
      if (!e.deltaY || e.metaKey) return;
      e.preventDefault();
      const b = scope.getBoundingClientRect();
      if (!b.width || !b.height) return;
      zoomScope(
        Math.exp(-clamp(wheelPixels(e, scope), -200, 200) * 0.003),
        (e.clientX - b.left) / b.width - 0.5,
        (e.clientY - b.top) / b.height - 0.5,
      );
    },
    { passive: false },
  );
  bindSurfaceGestures(scope, {
    tap({ x, y }) {
      const b = scope.getBoundingClientRect();
      if (!b.width || !b.height) return;
      select(
        pickRadarTarget(
          hits,
          ((x - b.left) * scope.clientWidth) / b.width,
          ((y - b.top) * scope.clientHeight) / b.height,
        ),
      );
    },
    pan(dx, dy) {
      if (!scope.clientWidth || !scope.clientHeight) return;
      scopeView.dx += dx / scope.clientWidth;
      scopeView.dy += dy / scope.clientHeight;
      limitScope();
    },
    pinch(scale, before, after) {
      const b = scope.getBoundingClientRect();
      if (!b.width || !b.height) return;
      zoomScope(
        scale,
        (before.x - b.left) / b.width - 0.5,
        (before.y - b.top) / b.height - 0.5,
      );
      scopeView.dx += (after.x - before.x) / b.width;
      scopeView.dy += (after.y - before.y) / b.height;
      limitScope();
    },
  });
  requiredElement('.out', panel).onclick = () => zoomScope(1 / 1.6);
  fit.onclick = resetScope;
  requiredElement('.in', panel).onclick = () => zoomScope(1.6);
  scope.ondblclick = resetScope;
  scope.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    switch (e.key) {
      case '+':
      case '=':
        zoomScope(1.2);
        break;
      case '-':
        zoomScope(1 / 1.2);
        break;
      case '0':
        resetScope();
        break;
      case 'ArrowLeft':
        scopeView.dx -= 0.08;
        break;
      case 'ArrowRight':
        scopeView.dx += 0.08;
        break;
      case 'ArrowUp':
        scopeView.dy -= 0.08;
        break;
      case 'ArrowDown':
        scopeView.dy += 0.08;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (e.key !== '0') limitScope();
  };

  let width = 0,
    height = 0;
  function resize(w: number, h: number) {
    if (width && height) {
      const previous = radarProjection(width, height, bounds()),
        next = radarProjection(w, h, bounds());
      const ratio =
        (next.sx(1) - next.sx(0)) / (previous.sx(1) - previous.sx(0));
      scopeView.dx *= (ratio * width) / w;
      scopeView.dy *= (ratio * height) / h;
    }
    width = w;
    height = h;
  }
  return {
    reset() {
      width = height = 0;
      marked = undefined;
      if (mode === 'surface') {
        const presets = $('runway-presets');
        presets.replaceChildren();
        for (const { label, points } of surfacePresets(host().mission)) {
          const button = append(presets, 'button', '', label);
          button.type = 'button';
          button.onclick = () => focus(points, button);
        }
      } else {
        const wide = $('wide-air');
        wide.onclick = () => {
          Object.assign(scopeView, { zoom: 0.6, dx: 0, dy: 0 });
          mark(wide);
        };
      }
      resetScope();
    },
    paint() {
      const w = scope.clientWidth,
        h = scope.clientHeight;
      if (!w || !h) {
        hits = [];
        return;
      }
      if (w !== width || h !== height) resize(w, h);
      const tower = host(),
        id = selection(),
        plane = id && tower.view.planes[id];
      const disabled =
        !plane ||
        (mode === 'air'
          ? isSurfaceTarget(plane)
          : !isSurfaceTarget(plane) && plane.phase !== 'final');
      if (locate.disabled !== disabled) locate.disabled = disabled;
      hits = radar(
        scope,
        tower.view,
        id,
        scopeView,
        tower.mission,
        mode,
        preview(),
      );
    },
  };
}

export function bindRadarPanel(controls: RadarControls) {
  const surface = bindScope('surface', controls),
    air = bindScope('air', controls);
  const desk = requiredElement('.desk'),
    expand = $('expand-surface'),
    finals = $('finals');
  function show(mode: RadarMode) {
    desk.dataset.scope = mode;
    for (const name of ['air', 'surface'])
      $(name + '-tab').setAttribute('aria-pressed', String(name === mode));
  }
  $('surface-tab').onclick = () => show('surface');
  $('air-tab').onclick = () => show('air');
  function setExpanded(value: boolean) {
    desk.classList.toggle('expanded', value);
    expand.setAttribute('aria-pressed', String(value));
    expand.textContent = value ? 'Restore' : 'Expand';
  }
  const key = 'short-final:expanded-surface';
  try {
    setExpanded(localStorage.getItem(key) === 'true');
  } catch {
    setExpanded(false);
  }
  expand.onclick = () => {
    const value = !desk.classList.contains('expanded');
    setExpanded(value);
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* Storage is optional. */
    }
  };
  const buttons = Array.from({ length: 3 }, () => append(finals, 'button'));
  const empty = append(finals, 'span', '', 'No aircraft on final');
  let last = -Infinity;
  function updateFinals() {
    const { view, mission } = controls.host();
    if (view.t >= last && view.t - last < 0.5) return;
    last = view.t;
    const arrivals = onFinal(mission.airport, view.planes);
    empty.hidden = arrivals.length > 0;
    buttons.forEach((button, i) => {
      const arrival = arrivals[i];
      button.hidden = !arrival;
      if (!arrival) return;
      const { plane, nm } = arrival;
      const label =
        (plane.stripIdent ?? plane.flight ?? plane.callsign) +
        ' · ' +
        plane.rwy;
      const distance = nm.toFixed(1) + ' NM';
      if (button.textContent !== label + distance) {
        button.textContent = label;
        append(button, 'strong', '', distance);
      }
      button.onclick = () => {
        show('air');
        controls.select(plane.id);
      };
    });
  }
  return {
    reset() {
      surface.reset();
      air.reset();
      last = -Infinity;
      show(
        (controls.host().view.controlMode ?? 'tower') === 'tower'
          ? 'air'
          : 'surface',
      );
    },
    paint() {
      surface.paint();
      air.paint();
      if (finals.clientWidth) updateFinals();
    },
  };
}
