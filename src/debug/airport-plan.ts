import type { Point } from '../game/types.ts';
import { SFO_SCENERY_RUNWAYS } from '../render/sfo-scenery.ts';
import { SFO_DETAIL } from '../render/terrain/sfo-detail.ts';
import { SFO_TAXI_PAVEMENT } from '../render/terrain/sfo-pavement.ts';
import { renderTerminals, SFO_ROOF } from '../render/terrain/sfo-roofs.ts';
import { SFO_ORTHO } from '../render/terrain/sfo-terrain.ts';
import { bindSurfaceGestures } from '../ui/surface-gestures.ts';
import { $, element } from './dom.ts';
import { drawTaxiOverlay, type WorldBounds } from './taxi-overlay.ts';

const world = extent(SFO_ORTHO);
const field = extent(
  [
    ...SFO_TAXI_PAVEMENT.flat(2),
    ...SFO_SCENERY_RUNWAYS.flatMap(({ a, b }) => [a, b]),
  ].map(([x, z]) => ({ xMin: x, xMax: x, zMin: z, zMax: z })),
  150,
);
const maxScale = 3.5;
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function extent(areas: WorldBounds[], padding = 0): WorldBounds {
  return {
    xMin: Math.min(...areas.map((area) => area.xMin)) - padding,
    xMax: Math.max(...areas.map((area) => area.xMax)) + padding,
    zMin: Math.min(...areas.map((area) => area.zMin)) - padding,
    zMax: Math.max(...areas.map((area) => area.zMax)) + padding,
  };
}

interface MapTile extends WorldBounds {
  url: string;
  label: string;
  layer: 'aerial' | 'detail' | 'roofs';
  image?: HTMLImageElement;
}
const tiles: MapTile[] = [
  { ...SFO_ORTHO[0], label: 'Northwest aerial tile', layer: 'aerial' },
  { ...SFO_ORTHO[1], label: 'Airfield aerial tile', layer: 'aerial' },
  { ...SFO_DETAIL[0], label: 'Terminal apron', layer: 'detail' },
  { ...SFO_DETAIL[1], label: 'Runway 28 thresholds', layer: 'detail' },
  { ...SFO_DETAIL[2], label: 'Runway intersection', layer: 'detail' },
  { ...SFO_ROOF, label: 'Terminal roofs', layer: 'roofs' },
];
const places = new Map([
  ['field', { label: 'Full airport', bounds: field }],
  ['all', { label: 'Full imagery extent', bounds: world }],
  ...tiles.map(
    (tile) =>
      [
        tile.url.slice('/terrain/'.length, -'.webp'.length),
        { label: tile.label, bounds: tile },
      ] as const,
  ),
]);

const layerKeys = ['aerial', 'detail', 'roofs', 'taxi'] as const;
const layerParameters = {
  aerial: 'imagery',
  detail: 'detail',
  roofs: 'roofs',
  taxi: 'taxi',
};
type Layer = (typeof layerKeys)[number];
type Layers = Record<Layer, boolean>;
type ScreenPoint = { x: number; y: number };

export function createAirportPlan(onChange: () => void) {
  const canvas = $<HTMLCanvasElement>('plan-canvas');
  const g = canvas.getContext('2d')!;
  const focus = $<HTMLSelectElement>('plan-focus');
  focus.append(
    ...[...places].map(([key, place]) => new Option(place.label, key)),
  );
  const sources = $('plan-sources');
  for (const { label, url } of tiles) {
    const link = element('a', label);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    sources.append(link);
  }

  const layers: Layers = {
    aerial: true,
    detail: true,
    roofs: true,
    taxi: true,
  };
  let pendingFocus = 'field';
  let centerX = 0,
    centerZ = 0,
    scale = 1;
  let width = 0,
    height = 0;
  let loading: Promise<void> | undefined;
  let frame = 0;

  const fitScale = (bounds: WorldBounds, padding: number) =>
    Math.min(
      Math.max(1, width - padding * 2) / (bounds.xMax - bounds.xMin),
      Math.max(1, height - padding * 2) / (bounds.zMax - bounds.zMin),
    );
  const minScale = () => fitScale(world, 16) * 0.75;

  function requestDraw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  function fit(key: string) {
    pendingFocus = key;
    focus.value = key;
    requestDraw();
  }

  function keepInBounds() {
    centerX = clamp(centerX, world.xMin, world.xMax);
    centerZ = clamp(centerZ, world.zMin, world.zMax);
  }

  function leavePreset() {
    if (!focus.value) return;
    pendingFocus = '';
    focus.value = '';
    onChange();
  }

  function pan(dx: number, dy: number) {
    leavePreset();
    centerX -= dx / scale;
    centerZ -= dy / scale;
    keepInBounds();
    requestDraw();
  }

  function zoom(factor: number, from?: ScreenPoint, to = from) {
    const next = clamp(scale * factor, minScale(), maxScale);
    if (from && to) {
      const rect = canvas.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      centerX += (from.x - x) / scale - (to.x - x) / next;
      centerZ += (from.y - y) / scale - (to.y - y) / next;
    }
    leavePreset();
    scale = next;
    keepInBounds();
    requestDraw();
  }

  function draw() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const resized =
      width !== canvas.clientWidth || height !== canvas.clientHeight;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (pendingFocus || (resized && focus.value)) {
      const { bounds } =
        places.get(pendingFocus || focus.value) ?? places.get('field')!;
      centerX = (bounds.xMin + bounds.xMax) / 2;
      centerZ = (bounds.zMin + bounds.zMax) / 2;
      scale = Math.min(maxScale, fitScale(bounds, 24));
      pendingFocus = '';
    }
    scale = clamp(scale, minScale(), maxScale);
    const ratio = Math.min(
      devicePixelRatio || 1,
      2,
      Math.sqrt(5_500_000 / (width * height)),
    );
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    g.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    const sx = (x: number) => (x - centerX) * scale + width / 2;
    const sz = (z: number) => (z - centerZ) * scale + height / 2;

    g.fillStyle = '#172a36';
    g.fillRect(0, 0, width, height);
    for (const tile of tiles) {
      if (!tile.image || !layers[tile.layer]) continue;
      const left = sx(tile.xMin),
        top = sz(tile.zMin);
      const w = sx(tile.xMax) - left,
        h = sz(tile.zMax) - top;
      if (left + w < 0 || top + h < 0 || left > width || top > height) continue;
      if (tile.layer === 'roofs') {
        g.save();
        g.beginPath();
        for (const terminal of renderTerminals) {
          for (const [[x, z], ...ring] of [
            terminal.footprint,
            ...(('holes' in terminal && terminal.holes) || []),
          ]) {
            g.moveTo(sx(x), sz(z));
            for (const [px, pz] of ring) g.lineTo(sx(px), sz(pz));
            g.closePath();
          }
        }
        g.clip('evenodd');
      }
      g.drawImage(tile.image, left, top, w, h);
      if (tile.layer === 'roofs') g.restore();
    }
    drawRunways(g, sx, sz, !layers.aerial && !layers.detail);
    if (layers.taxi) drawTaxiOverlay(g, { sx, sz }, scale > 0.38);
    updateScale();
  }

  function updateScale() {
    const distance =
      [10_000, 5_000, 2_000, 1_000, 500, 200, 100, 50, 20].find(
        (meters) => meters * scale <= Math.min(112, width / 3),
      ) ?? 20;
    $('plan-scale').textContent =
      distance >= 1000 ? `${distance / 1000} km` : `${distance} m`;
    $('plan-scale').style.width = `${Math.round(distance * scale)}px`;
    $<HTMLButtonElement>('plan-zoom-out').disabled = scale <= minScale();
    $<HTMLButtonElement>('plan-zoom-in').disabled = scale >= maxScale;
  }

  function syncLayers() {
    for (const layer of layerKeys)
      $('plan-' + layer).setAttribute('aria-pressed', String(layers[layer]));
    $('taxi-legend').hidden = !layers.taxi;
  }

  for (const layer of layerKeys) {
    $('plan-' + layer).addEventListener('click', () => {
      layers[layer] = !layers[layer];
      syncLayers();
      requestDraw();
      onChange();
    });
  }
  focus.addEventListener('change', () => {
    fit(focus.value);
    onChange();
  });
  $('plan-reset').addEventListener('click', () => {
    fit('field');
    onChange();
  });
  const step = 1.4;
  $('plan-zoom-in').addEventListener('click', () => zoom(step));
  $('plan-zoom-out').addEventListener('click', () => zoom(1 / step));
  bindSurfaceGestures(canvas, { pan, pinch: zoom });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const units =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
      zoom(Math.exp(clamp(-event.deltaY * units * 0.002, -1, 1)), {
        x: event.clientX,
        y: event.clientY,
      });
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', (event) => {
    const directions: Record<string, Point> = {
      ArrowLeft: [60, 0],
      ArrowRight: [-60, 0],
      ArrowUp: [0, 60],
      ArrowDown: [0, -60],
    };
    if (directions[event.key]) pan(...directions[event.key]);
    else if (event.key === '+' || event.key === '=') zoom(step);
    else if (event.key === '-') zoom(1 / step);
    else if (event.key === '0') {
      fit('field');
      onChange();
    } else return;
    event.preventDefault();
  });
  new ResizeObserver(requestDraw).observe(canvas);

  return {
    show() {
      requestDraw();
      loading ??= Promise.allSettled(
        tiles.map(async (tile) => {
          const image = new Image();
          image.src = tile.url;
          await image.decode();
          tile.image = image;
          requestDraw();
        }),
      ).then((results) => {
        const missing = results.filter(
          ({ status }) => status === 'rejected',
        ).length;
        if (missing)
          $('plan-status').textContent =
            `${missing} texture image${missing === 1 ? '' : 's'} could not load.`;
      });
    },
    readParams(params: URLSearchParams) {
      const key = params.get('view');
      fit(places.has(key) ? key : 'field');
      for (const layer of layerKeys)
        layers[layer] = params.get(layerParameters[layer]) !== '0';
      syncLayers();
    },
    writeParams(params: URLSearchParams) {
      if (focus.value && focus.value !== 'field')
        params.set('view', focus.value);
      for (const layer of layerKeys)
        if (!layers[layer]) params.set(layerParameters[layer], '0');
    },
  };
}

function drawRunways(
  g: CanvasRenderingContext2D,
  sx: (x: number) => number,
  sz: (z: number) => number,
  diagram: boolean,
) {
  const label = (name: string, x: number, z: number) => {
    g.lineWidth = 4;
    g.strokeStyle = '#12232b';
    g.fillStyle = '#f2f6f4';
    g.strokeText(name, sx(x), sz(z));
    g.fillText(name, sx(x), sz(z));
  };
  g.font = '650 11px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const { a, b, left, right } of SFO_SCENERY_RUNWAYS) {
    const [x, z] = a;
    const [endX, endZ] = b;
    const length = Math.hypot(endX - x, endZ - z);
    const ux = (endX - x) / length;
    const uz = (endZ - z) / length;
    const dx = -uz * 30.5;
    const dz = ux * 30.5;
    g.beginPath();
    g.moveTo(sx(x + dx), sz(z + dz));
    g.lineTo(sx(endX + dx), sz(endZ + dz));
    g.lineTo(sx(endX - dx), sz(endZ - dz));
    g.lineTo(sx(x - dx), sz(z - dz));
    g.closePath();
    g.lineWidth = 1.2;
    g.fillStyle = diagram ? '#41586a' : '#2336433d';
    g.strokeStyle = '#d7e2e8';
    g.fill();
    g.stroke();
    label(left, x - ux * 87, z - uz * 87);
    label(right, endX + ux * 87, endZ + uz * 87);
  }
}
