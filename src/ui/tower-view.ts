import { anchoredZoom, limitTilt } from '../render/tower-optics.ts';
import type { TaxiPreview } from '../simulation/types.ts';
import type { Conditions } from '../environment/conditions.ts';
import { sceneryFor } from '../render/scenery.ts';
import { append, byId as $, requiredElement } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';

import { cab } from '../render/views.ts';
import { bindRadarPanel } from './radar-panel.ts';
import { bindSurfaceGestures, wheelPixels } from './surface-gestures.ts';
import {
  TOWER_ZOOM,
  clampViewZoom,
  cabMullions,
  cabSill,
} from '../render/view-math.ts';
type GraphicsModule = typeof import('../render/tower-3d.ts');
let glModule: Promise<GraphicsModule | null> | null = null;
const get3d = () =>
  (glModule ??= import('../render/tower-3d.ts').catch(() => null));

export function createTowerView(
  host: () => ShiftHost,
  selection: () => string | null,
  select: (id: string | null) => void,
) {
  const cam = {
    pan: 0.22,
    tilt: 0,
    zoom: 1,
    trackZoom: 1.55,
    tags: false,
    tracking: false,
  };
  let taxiPreview: TaxiPreview | undefined;
  const radars = bindRadarPanel({
    host,
    selection,
    select,
    preview: () => taxiPreview,
  });
  type TowerWorld = ReturnType<GraphicsModule['createTower3D']>;
  let plan: ReturnType<GraphicsModule['planFleet']> | undefined;
  let world3d: TowerWorld | null = null;
  let generation = 0;
  function fallback() {
    generation++;
    plan?.close();
    plan = undefined;
    if (world3d?.ready) world3d.dispose();
    world3d = null;
    $('tags3d').hidden = true;
    $('cab3d').classList.remove('ready');
    $<HTMLCanvasElement>('cab3d').hidden = true;
  }
  async function prepare() {
    fallback();
    centerView();
    taxiPreview = undefined;
    $('game').dataset.position = host().view.controlMode ?? 'tower';
    radars.reset();
    const token = generation;
    const canvas = $<HTMLCanvasElement>('cab3d');
    const mission = host().mission;
    if (
      !sceneryFor(mission.airport).world ||
      !canvas.getContext('webgl2', {
        antialias: true,
        powerPreference: 'high-performance',
      })
    )
      return;
    const api = await get3d();
    if (!api || generation !== token) return;
    plan = api.planFleet(mission);
    plan.advance(0);
    world3d = api.createTower3D(canvas, mission.airport);
    if (!world3d.ready) {
      fallback();
      return;
    }
    canvas.hidden = !world3d.ready;
  }
  const tagNodes = new Map();
  const frameSvg = $('window-frame'),
    mullionGroup = requiredElement<SVGGElement>('g', frameSvg);
  const mullionNodes = Array.from({ length: 10 }, () =>
    mullionGroup.appendChild(
      document.createElementNS('http://www.w3.org/2000/svg', 'polygon'),
    ),
  );
  const deskShell = requiredElement('.desk-shell');
  const viewport = $<HTMLDivElement>('viewport');
  const deskParent = deskShell.parentElement;
  if (!deskParent) throw new Error('Missing desk container');
  let sillTop = 0;
  let sillRise = 0;
  const sillObserver = new ResizeObserver(() => {
    sillRise = -deskShell.offsetTop;
    sillTop = deskParent.offsetTop - sillRise - viewport.offsetTop;
  });
  sillObserver.observe(deskShell);
  sillObserver.observe(viewport);

  function renderPanes(
    view:
      | ReturnType<typeof cab>
      | ReturnType<Extract<TowerWorld, { ready: true }>['paneCamera']>,
  ) {
    if (!view?.w || !view.h) return;
    const viewBox = '0 0 ' + view.w + ' ' + view.h;
    if (frameSvg.getAttribute('viewBox') !== viewBox)
      frameSvg.setAttribute('viewBox', viewBox);
    const posts = cabMullions(view);
    for (let i = 0; i < mullionNodes.length; i++) {
      const coords =
        posts[i]?.map((p) => p.map((n) => n.toFixed(2)).join(',')).join(' ') ||
        '';
      if (mullionNodes[i].getAttribute('points') !== coords)
        mullionNodes[i].setAttribute('points', coords);
    }
    if (sillRise > 0) {
      const edge = cabSill(posts, view.w, sillTop, sillRise)
        .map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`)
        .join(', ');
      if (deskShell.style.getPropertyValue('--sill-edge') !== edge)
        deskShell.style.setProperty('--sill-edge', edge);
    }
  }
  let lastPaint = 0;
  let perspective: {
    heading: number;
    listener?: { x: number; y: number; z: number };
  } = { heading: 0 };
  function renderScene(now: number, conditions: Conditions) {
    const tower = host();
    const { view: s, started, paused } = tower;
    const selected = selection();
    const interval = world3d?.ready ? (!started || paused ? 93 : 40) : 0;
    if (now - lastPaint < interval) return;
    lastPaint = now;
    const use = !!(
      world3d?.ready &&
      world3d.render(
        s,
        conditions,
        cam.pan,
        cam.tracking ? cam.trackZoom : cam.zoom,
        cam.tracking ? selected : null,
        cam.tilt,
      )
    );
    $<HTMLCanvasElement>('cab3d').classList.toggle('ready', use);
    $('tags3d').hidden = !use;
    if (!use || !world3d?.ready) {
      perspective = { heading: cam.pan };
      renderPanes(
        cab(
          $<HTMLCanvasElement>('cab'),
          s,
          selected,
          cam,
          tower.mission,
          conditions,
        ),
      );
      return;
    }
    const pane = world3d.paneCamera();
    perspective = {
      heading: pane?.heading ?? cam.pan,
      listener: sceneryFor(tower.mission.airport).camera,
    };
    renderPanes(pane);
    for (const [id, node] of tagNodes)
      if (!s.planes[id]) {
        node.remove();
        tagNodes.delete(id);
      }
    for (const p of Object.values(s.planes)) {
      if (!tagNodes.has(p.id))
        tagNodes.set(
          p.id,
          append($('tags3d'), 'span', 'tag3d', p.callsign ?? p.id),
        );
      const node = tagNodes.get(p.id);
      const xy =
        (cam.tags || p.id === selected) &&
        !['departed', 'parked'].includes(p.phase)
          ? world3d.tag(p)
          : null;
      node.hidden = !xy;
      if (xy) {
        node.style.left = xy[0] + '%';
        node.style.top = xy[1] + '%';
        node.classList.toggle('selected', p.id === selected);
      }
    }
  }
  function updateBearing() {
    $('bearing').textContent =
      String((360 + Math.round((cam.pan * 180) / Math.PI)) % 360).padStart(
        3,
        '0',
      ) + '°';
  }
  const clamp = (n: number, min: number, max: number) =>
    Math.max(min, Math.min(max, n));
  const cabZoomKey = () => (cam.tracking ? 'trackZoom' : 'zoom');
  function changeCabZoom(scale: number, pointer?: { x: number; y: number }) {
    const key = cabZoomKey();
    const zoom = clampViewZoom(cam[key] * scale, TOWER_ZOOM);
    if (zoom === cam[key]) return;
    if (!pointer || cam.tracking) {
      cam[key] = zoom;
      return;
    }
    const b = $('cab').getBoundingClientRect();
    if (!b.width || !b.height) return;
    Object.assign(
      cam,
      anchoredZoom(
        cam,
        zoom,
        b.width,
        b.height,
        pointer.x - b.left,
        pointer.y - b.top,
        $('cab3d').classList.contains('ready'),
      ),
    );
    updateBearing();
  }
  $<HTMLCanvasElement>('cab').addEventListener(
    'wheel',
    (e) => {
      if (!e.deltaY || e.metaKey) return;
      e.preventDefault();
      changeCabZoom(
        Math.exp(
          -clamp(wheelPixels(e, $<HTMLCanvasElement>('cab')), -200, 200) *
            0.003,
        ),
        { x: e.clientX, y: e.clientY },
      );
    },
    { passive: false },
  );
  function centerView() {
    const view = host().mission.airport.view;
    cam.tracking = false;
    cam.pan =
      $<HTMLCanvasElement>('cab').clientWidth < 580 ? view.mobilePan : view.pan;
    cam.zoom = view.zoom;
    cam.tilt = 0;
    updateBearing();
  }
  function trackSelected() {
    if (!host().started || !selection() || !world3d?.ready) return;
    cam.tracking = !cam.tracking;
    if (cam.tracking) cam.trackZoom = Math.max(cam.zoom, 1.55);
  }
  const cancelCameraGesture = bindSurfaceGestures($<HTMLCanvasElement>('cab'), {
    pan(dx, dy) {
      if (!dx && !dy) return;
      cam.tracking = false;
      const sensitivity = 400 * Math.max(1, cam.zoom);
      const a = cam.pan - dx / sensitivity;
      cam.pan = Math.atan2(Math.sin(a), Math.cos(a));
      cam.tilt = limitTilt(cam.tilt + dy / sensitivity);
      updateBearing();
    },
    pinch(scale, before) {
      changeCabZoom(scale, before);
    },
  });
  return {
    prepare,
    fallback,
    cancelGestures() {
      cancelCameraGesture();
      radars.cancelGestures();
    },
    previewTaxi(route?: TaxiPreview) {
      taxiPreview = route;
    },
    centerView,
    trackSelected,
    toggleTags() {
      cam.tags = !cam.tags;
    },
    untrack() {
      cam.tracking = false;
    },
    paint(now: number, conditions: Conditions) {
      plan?.advance(host().view.t);
      renderScene(now, conditions);
      radars.paint();
      return perspective;
    },
  };
}
