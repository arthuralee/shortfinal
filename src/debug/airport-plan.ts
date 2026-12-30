import type { Point } from '../simulation/types.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import { airports } from '../airports/catalog.ts';
import { defaultMission } from '../scenarios/missions.ts';
import { runwayDiagram } from '../render/runway-diagram.ts';
import { bindSurfaceGestures } from '../ui/surface-gestures.ts';
import { $, element } from './dom.ts';
import { drawTaxiOverlay } from './taxi-overlay.ts';
import { airportArt, type MapTile, type WorldBounds } from './airport-art.ts';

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
  const airportSelect = $<HTMLSelectElement>('plan-airport');
  const sources = $('plan-sources');
  airportSelect.replaceChildren(
    ...[...airports.values()].map(({ code, name }) => new Option(name, code)),
  );
  airportSelect.closest('label')!.hidden = airports.size < 2;

  const layers: Layers = {
    aerial: true,
    detail: true,
    roofs: true,
    taxi: true,
  };
  let airport = defaultMission.airport;
  let runways: ReturnType<typeof runwayDiagram>;
  let routes: Point[][];
  let art = airportArt.get(airport.code);
  let tiles: (MapTile & { image?: HTMLImageElement })[];
  let places: Map<string, { label: string; bounds: WorldBounds }>;
  let world: WorldBounds;
  let pendingFocus = 'field';
  let centerX = 0,
    centerZ = 0,
    scale = 1;
  let width = 0,
    height = 0;
  let frame = 0;

  const fitScale = (bounds: WorldBounds, padding: number) =>
    Math.min(
      Math.max(1, width - padding * 2) / (bounds.xMax - bounds.xMin),
      Math.max(1, height - padding * 2) / (bounds.zMax - bounds.zMin),
    );
  const minScale = () => fitScale(world, 16) * 0.75;

  function loadAirport(code: string) {
    airport = airports.get(code) ?? defaultMission.airport;
    airportSelect.value = airport.code;
    $('plan-airport-label').textContent = airport.city + ' · ' + airport.code;
    canvas.setAttribute('aria-label', airport.code + ' airport plan');
    $('plan-status').textContent = '';
    art = airportArt.get(airport.code);
    runways = runwayDiagram(airport);
    const { taxiPaths, groundPaths } = createAirportGeometry(airport);
    routes = [
      ...taxiPaths(),
      ...groundPaths().flatMap(({ pushback, taxi }) =>
        pushback.length ? [pushback, taxi] : [taxi],
      ),
    ];
    const field = extent(
      [
        ...(art?.pavement.flat(2) ?? []),
        ...runways.flatMap(({ outline }) => outline),
        ...routes.flat(),
      ].map(([x, z]) => ({ xMin: x, xMax: x, zMin: z, zMax: z })),
      150,
    );
    tiles = art?.tiles.map((tile) => ({ ...tile })) ?? [];
    const aerial = tiles.filter(({ layer }) => layer === 'aerial');
    world = aerial.length ? extent(aerial) : field;
    places = new Map([['field', { label: 'Full airport', bounds: field }]]);
    if (aerial.length)
      places.set('all', { label: 'Full imagery extent', bounds: world });
    for (const tile of tiles)
      places.set(
        tile.url
          .split('/')
          .at(-1)!
          .replace(/\.[^.]+$/, ''),
        {
          label: tile.label,
          bounds: tile,
        },
      );
    focus.replaceChildren(
      new Option('Custom view', ''),
      ...[...places].map(([key, place]) => new Option(place.label, key)),
    );
    focus.options[0].disabled = true;
    sources.replaceChildren(
      ...tiles.map(({ label, url }) => {
        const link = element('a', label);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        return link;
      }),
    );
    for (const layer of layerKeys)
      $('plan-' + layer).hidden =
        layer !== 'taxi' && !tiles.some((tile) => tile.layer === layer);
    $('plan-pavement-legend').hidden = !art?.pavement.length;
    fit('field');
  }

  const tileImages = new Map<string, Promise<HTMLImageElement>>();
  function loadTiles() {
    const visibleTiles = tiles;
    void Promise.allSettled(
      visibleTiles.map(async (tile) => {
        if (!tileImages.has(tile.url)) {
          const image = new Image();
          image.src = tile.url;
          tileImages.set(
            tile.url,
            image.decode().then(() => image),
          );
        }
        tile.image = await tileImages.get(tile.url);
        if (visibleTiles === tiles) requestDraw();
      }),
    ).then((results) => {
      if (visibleTiles !== tiles) return;
      const missing = results.filter(
        ({ status }) => status === 'rejected',
      ).length;
      $('plan-status').textContent = missing
        ? `${missing} texture image${missing === 1 ? '' : 's'} could not load.`
        : '';
    });
  }

  airportSelect.addEventListener('change', () => {
    loadAirport(airportSelect.value);
    loadTiles();
    onChange();
  });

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
      if (tile.mask) {
        g.save();
        g.beginPath();
        for (const [[x, z], ...ring] of tile.mask) {
          g.moveTo(sx(x), sz(z));
          for (const [px, pz] of ring) g.lineTo(sx(px), sz(pz));
          g.closePath();
        }
        g.clip('evenodd');
      }
      g.drawImage(tile.image, left, top, w, h);
      if (tile.mask) g.restore();
    }
    const hasImagery = tiles.some(
      (tile) => tile.image && tile.layer !== 'roofs' && layers[tile.layer],
    );
    drawRunways(g, sx, sz, runways, !hasImagery);
    if (layers.taxi)
      drawTaxiOverlay(
        g,
        { sx, sz },
        routes,
        art?.pavement ?? [],
        scale > 0.38 ? (art?.taxiLabels ?? []) : [],
      );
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
      if (!tiles) loadAirport(airport.code);
      requestDraw();
      loadTiles();
    },
    readParams(params: URLSearchParams) {
      loadAirport(params.get('airport') ?? '');
      const key = params.get('view');
      fit(key && places.has(key) ? key : 'field');
      for (const layer of layerKeys)
        layers[layer] = params.get(layerParameters[layer]) !== '0';
      syncLayers();
    },
    writeParams(params: URLSearchParams) {
      if (airport !== defaultMission.airport)
        params.set('airport', airport.code);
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
  runways: ReturnType<typeof runwayDiagram>,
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
  for (const { a, b, left, right, outline } of runways) {
    const [x, z] = a;
    const [endX, endZ] = b;
    const length = Math.hypot(endX - x, endZ - z);
    const ux = (endX - x) / length;
    const uz = (endZ - z) / length;
    const [[firstX, firstZ], ...corners] = outline;
    g.beginPath();
    g.moveTo(sx(firstX), sz(firstZ));
    for (const [px, pz] of corners) g.lineTo(sx(px), sz(pz));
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
