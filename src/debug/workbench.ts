import { imageDimensions, fetchAsset, readModel } from './asset-checks.ts';
import { inspectAircraft } from '../render/views.ts';
import { createScenarioInspector } from './scenarios.ts';
import { createRadioTests } from './radio-tests.ts';
import {
  defaultMagnification,
  defaultOrbit,
  defaultTilt,
  drawAircraftPreview,
  previewAngles,
} from './aircraft-preview.ts';
import { fleet as aircraft, type WorkbenchAircraft } from './fleet-catalog.ts';
import {
  $,
  element,
  bindTabs,
  setNotice,
  setImageScale,
  addGroup,
  setFacts,
} from './dom.ts';
import { createAirportPlan } from './airport-plan.ts';

const tabs = ['airports', 'aircraft', 'scenarios', 'radio', 'checks'];
const modes = ['model', 'atlas', 'fallback'];
let tab = 'airports';
let currentPlane: WorkbenchAircraft | undefined;
let aircraftMode: string, visibleAircraftMode: string | null;
let viewer: ReturnType<
  typeof import('../render/tower-3d.ts').createAircraftInspector
>;
let aircraftSheet: HTMLImageElement;
let angle = defaultOrbit,
  tilt = defaultTilt,
  modelRequest = 0;
let magnification = defaultMagnification;
let atlas: [string, Blob][] = [];
let atlasUrl: string | undefined;
const modelCache = new Map<string, ReturnType<typeof readModel>>();
const previewCache = new Map<string, Promise<HTMLImageElement>>();

const airportPlan = createAirportPlan(() => writeLocation());
const scenarioInspector = createScenarioInspector(() => writeLocation());
const radioTests = createRadioTests();

$('atlas-size').addEventListener('click', () => {
  setImageScale(
    'atlas-size',
    'atlas-scroll',
    $('atlas-size').getAttribute('aria-pressed') !== 'true',
  );
});

function renderAircraft() {
  if (tab !== 'aircraft' || !currentPlane) return;
  if (visibleAircraftMode === 'model' && viewer?.ready)
    viewer.orbit(angle, tilt, magnification);
  if (visibleAircraftMode === 'preview' && aircraftSheet) {
    drawAircraftPreview(
      $<HTMLCanvasElement>('aircraft-preview'),
      aircraftSheet,
      angle,
      tilt,
      magnification,
    );
  }
  if (visibleAircraftMode === 'fallback')
    inspectAircraft($<HTMLCanvasElement>('fallback-view'), currentPlane, angle);
}

function showAircraftStage(mode: string | null) {
  visibleAircraftMode = mode;
  $<HTMLCanvasElement>('model-view').hidden = mode !== 'model';
  $<HTMLCanvasElement>('aircraft-preview').hidden = mode !== 'preview';
  $<HTMLCanvasElement>('fallback-view').hidden = mode !== 'fallback';
  $('atlas-scroll').hidden = mode !== 'atlas';
  $('atlas-toolbar').hidden = mode !== 'atlas';
  $('orbit-toolbar').hidden = !['model', 'preview', 'fallback'].includes(
    mode ?? '',
  );
  $<HTMLButtonElement>('orbit-top').disabled = !['model', 'preview'].includes(
    mode ?? '',
  );
  $('zoom-in').hidden = $('zoom-out').hidden = mode === 'fallback';
  $('orbit-hint').textContent =
    mode === 'model' ? 'Drag to orbit' : 'Drag to rotate';
  const label = {
    model: 'Live 3D',
    preview: 'Rendered preview',
    fallback: 'Procedural drawing',
    atlas: 'Source texture',
  }[mode ?? ''];
  $('aircraft-stage').classList.toggle(
    'studio',
    mode === 'model' || mode === 'preview',
  );
  const tag = $('aircraft-render-label');
  tag.hidden = !label;
  tag.textContent = label ?? '';
}

async function showRenderedPreview(
  plane: WorkbenchAircraft,
  request: number,
  reason: string,
) {
  try {
    if (!previewCache.has(plane.key)) {
      const image = new Image();
      image.src = `/models/previews/${plane.key}.webp`;
      previewCache.set(
        plane.key,
        image
          .decode()
          .then(() => image)
          .catch((error) => {
            previewCache.delete(plane.key);
            throw error;
          }),
      );
    }
    const sheet = await previewCache.get(plane.key)!;
    if (request !== modelRequest) return;
    aircraftSheet = sheet;
    showAircraftStage('preview');
    $('aircraft-status').textContent =
      `${reason} Showing a saved render of the aircraft.`;
  } catch {
    if (request !== modelRequest) return;
    showAircraftStage('fallback');
    setNotice('aircraft-notice', '');
    $('aircraft-status').textContent =
      `${reason} Showing the procedural drawing.`;
    renderAircraft();
    return;
  }
  setNotice('aircraft-notice', '');
  renderAircraft();
}

function releaseAtlas() {
  if (atlasUrl) URL.revokeObjectURL(atlasUrl);
  atlasUrl = undefined;
  $<HTMLImageElement>('atlas-image').removeAttribute('src');
}

async function showAtlasImage(index: number, request: number) {
  if (!currentPlane || !atlas[index]) return;
  releaseAtlas();
  setImageScale('atlas-size', 'atlas-scroll', false);
  const [label, blob] = atlas[index];
  const image = $<HTMLImageElement>('atlas-image');
  image.hidden = true;
  image.alt = `${currentPlane.carrier} · ${label}`;
  atlasUrl = URL.createObjectURL(blob);
  image.src = atlasUrl;
  const pendingImage = atlasUrl;
  setNotice('aircraft-notice', 'Decoding livery texture…');
  try {
    await image.decode();
    if (request !== modelRequest || pendingImage !== atlasUrl) return;
    image.hidden = false;
    setNotice('aircraft-notice', '');
    $('aircraft-status').textContent =
      `${label} · ${imageDimensions(image.naturalWidth, image.naturalHeight)}`;
  } catch {
    if (request === modelRequest && pendingImage === atlasUrl) {
      setNotice('aircraft-notice', 'This image could not be decoded.');
      $('aircraft-status').textContent = label;
    }
  }
}

async function showPlane(plane: WorkbenchAircraft, mode: string) {
  const request = ++modelRequest;
  if (plane !== currentPlane) {
    angle = defaultOrbit;
    tilt = defaultTilt;
    magnification = defaultMagnification;
  }
  currentPlane = plane;
  const hasAtlas = Boolean(plane.embedded || plane.textureUrl);
  aircraftMode = mode === 'atlas' && !hasAtlas ? 'model' : mode;
  $('show-atlas').hidden = !hasAtlas;
  releaseAtlas();
  $('carrier').textContent = plane.carrier;
  $('aircraft-title').textContent = plane.name;
  $<HTMLAnchorElement>('aircraft-file').href = plane.url;
  const facts = [
    ['Aircraft type', plane.type],
    ['Model file', plane.url.split('/').pop()!],
  ];
  if (plane.textureUrl)
    facts.push(['Livery file', plane.textureUrl.split('/').pop()!]);
  setFacts('aircraft-facts', facts);

  for (const option of modes) {
    const button = $('show-' + option);
    button.setAttribute('aria-pressed', String(option === aircraftMode));
  }
  for (const button of $('aircraft-list').querySelectorAll('button')) {
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.key === plane.key),
    );
  }
  setNotice('aircraft-notice', '');

  if (aircraftMode === 'fallback') {
    showAircraftStage('fallback');
    $('aircraft-status').textContent =
      'Procedural aircraft drawing used by the 2D renderer.';
    renderAircraft();
    return;
  }

  showAircraftStage(null);
  $('aircraft-status').textContent =
    aircraftMode === 'model'
      ? 'Loading 3D model…'
      : 'Reading embedded livery textures…';
  setNotice('aircraft-notice', $('aircraft-status').textContent);

  if (aircraftMode === 'atlas') return showAtlas();
  async function showAtlas() {
    try {
      if (plane.textureUrl) {
        const file = await fetchAsset(plane.textureUrl, 'default').then((res) =>
          res.blob(),
        );
        if (request !== modelRequest) return;
        atlas = [[plane.textureUrl.split('/').pop()!, file]];
      } else {
        if (!modelCache.has(plane.key)) {
          modelCache.set(
            plane.key,
            readModel(plane.url).catch((error) => {
              modelCache.delete(plane.key);
              throw error;
            }),
          );
        }
        const model = await modelCache.get(plane.key)!;
        if (request !== modelRequest) return;
        atlas = model.images.map((blob, index) => [model.names[index], blob]);
        if (!atlas.length) throw new Error('This GLB has no embedded images.');
      }
      $<HTMLSelectElement>('atlas-select').replaceChildren(
        ...atlas.map(([label], index) => new Option(label, String(index))),
      );
      $('atlas-label').hidden = $<HTMLSelectElement>('atlas-select').hidden =
        atlas.length === 1;
      setFacts('aircraft-facts', [
        ...facts,
        [
          plane.textureUrl ? 'Livery textures' : 'Embedded images',
          String(atlas.length),
        ],
      ]);
      showAircraftStage('atlas');
      await showAtlasImage(0, request);
    } catch (error) {
      if (request !== modelRequest) return;
      setNotice('aircraft-notice', 'Could not open the livery textures.');
      $('aircraft-status').textContent =
        error instanceof Error ? error.message : String(error);
    }
    return;
  }

  try {
    const { createAircraftInspector } = await import('../render/tower-3d.ts');
    if (request !== modelRequest) return;
    viewer ??= createAircraftInspector($<HTMLCanvasElement>('model-view'));
    if (!viewer.ready) throw new Error('WebGL 2 is unavailable.');
    $<HTMLCanvasElement>('model-view').hidden = false;
    const drawn = await viewer.show(plane, angle);
    if (request !== modelRequest || tab !== 'aircraft') return;
    if (!drawn) throw new Error('The live 3D model could not be rendered.');
    showAircraftStage('model');
    setNotice('aircraft-notice', '');
    $('aircraft-status').textContent =
      'Textured model rendered by the simulator’s aircraft inspector.';
    renderAircraft();
  } catch (error) {
    if (request !== modelRequest) return;
    await showRenderedPreview(
      plane,
      request,
      error instanceof Error ? error.message : String(error),
    );
  }
}

function selectPlane(plane: WorkbenchAircraft | undefined, mode: string) {
  if (!plane) return;
  void showPlane(plane, mode);
  writeLocation();
}

for (const mode of modes)
  $('show-' + mode).addEventListener('click', () =>
    selectPlane(currentPlane, mode),
  );
$<HTMLSelectElement>('atlas-select').addEventListener(
  'change',
  () =>
    void showAtlasImage(
      Number($<HTMLSelectElement>('atlas-select').value),
      modelRequest,
    ),
);

function moveCamera(heading: number, elevation = tilt) {
  angle = heading;
  tilt = Math.min(1.48, Math.max(-0.08, elevation));
  renderAircraft();
}
$('orbit-left').addEventListener('click', () =>
  moveCamera(
    angle - (2 * Math.PI) / previewAngles,
    tilt > 1 ? defaultTilt : tilt,
  ),
);
$('orbit-right').addEventListener('click', () =>
  moveCamera(
    angle + (2 * Math.PI) / previewAngles,
    tilt > 1 ? defaultTilt : tilt,
  ),
);
$('orbit-side').addEventListener('click', () => moveCamera(Math.PI / 2, 0.1));
$<HTMLButtonElement>('orbit-top').addEventListener('click', () =>
  moveCamera(Math.PI / 2, 1.48),
);
function setMagnification(level: number) {
  magnification = Math.min(2.4, Math.max(0.7, level));
  renderAircraft();
}
$('zoom-in').addEventListener('click', () =>
  setMagnification(magnification * 1.2),
);
$('zoom-out').addEventListener('click', () =>
  setMagnification(magnification / 1.2),
);
$('orbit-reset').addEventListener('click', () => {
  magnification = defaultMagnification;
  moveCamera(defaultOrbit, defaultTilt);
});

for (const canvas of [
  $<HTMLCanvasElement>('model-view'),
  $<HTMLCanvasElement>('aircraft-preview'),
  $<HTMLCanvasElement>('fallback-view'),
]) {
  let drag: { x: number; y: number; angle: number; tilt: number } | undefined;
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    drag = { x: event.clientX, y: event.clientY, angle, tilt };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
    moveCamera(
      drag.angle - (event.clientX - drag.x) * 0.012,
      drag.tilt + (event.clientY - drag.y) * 0.008,
    );
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = undefined;
  });
}
$<HTMLCanvasElement>('model-view').addEventListener('webglcontextlost', () => {
  if (!currentPlane || visibleAircraftMode !== 'model') return;
  const request = ++modelRequest;
  showAircraftStage(null);
  setNotice('aircraft-notice', 'Loading rendered preview…');
  void showRenderedPreview(
    currentPlane,
    request,
    'The WebGL context was lost.',
  );
});
$<HTMLCanvasElement>('model-view').addEventListener(
  'webglcontextrestored',
  () => {
    if (currentPlane && tab === 'aircraft' && aircraftMode === 'model')
      void showPlane(currentPlane, aircraftMode);
  },
);

function renderAircraftLibrary() {
  const list = $('aircraft-list');
  const query = $<HTMLInputElement>('aircraft-search')
    .value.trim()
    .toLowerCase();
  list.replaceChildren();
  const matching = aircraft.filter((plane) =>
    [plane.name, plane.carrier, plane.code, plane.key].some((value) =>
      value.toLowerCase().includes(query),
    ),
  );
  if (matching.length) {
    addGroup(
      list,
      'Equipment & liveries',
      matching.map((plane) => ({
        id: plane.key,
        name: plane.name,
        icon: plane.code.split(' · ')[0],
        detail: [plane.carrier, plane.code].join(' · '),
        plane,
      })),
      currentPlane?.key,
      (item) => selectPlane(item.plane, 'model'),
    );
  }
  if (!matching.length)
    list.append(element('p', 'No matching aircraft.', 'subtle'));
}
$('aircraft-search').addEventListener('input', renderAircraftLibrary);
renderAircraftLibrary();

function showTab(key: string) {
  if (tab === 'radio' && key !== 'radio') radioTests.hide();
  tab = key;
  for (const id of tabs) {
    $('tab-' + id).setAttribute('aria-selected', String(id === tab));
    $('tab-' + id).tabIndex = id === tab ? 0 : -1;
    $(id).hidden = id !== tab;
  }
  if (tab === 'airports') airportPlan.show();
  if (tab === 'aircraft')
    void showPlane(currentPlane ?? aircraft[0], aircraftMode ?? 'model');
  if (tab === 'scenarios') scenarioInspector.render();
  if (tab === 'radio') radioTests.show();
}

function writeLocation(push = false) {
  const url = new URL(location.href);
  url.search = '';
  if (tab !== 'airports') url.searchParams.set('tab', tab);
  if (tab === 'airports') {
    airportPlan.writeParams(url.searchParams);
  } else if (tab === 'aircraft' && currentPlane) {
    url.searchParams.set('aircraft', currentPlane.key);
    if (aircraftMode !== 'model') url.searchParams.set('view', aircraftMode);
  } else if (tab === 'scenarios') {
    scenarioInspector.writeParams(url.searchParams);
  }
  if (url.href !== location.href)
    history[push ? 'pushState' : 'replaceState'](null, '', url);
}

function readLocation() {
  const params = new URLSearchParams(location.search);
  const requested = params.get('tab') ?? '';
  const key = tabs.includes(requested) ? requested : 'airports';
  if (key === 'airports') airportPlan.readParams(params);
  if (key === 'aircraft') {
    currentPlane =
      aircraft.find((plane) => plane.key === params.get('aircraft')) ??
      aircraft[0];
    aircraftMode = modes.includes(params.get('view') ?? '')
      ? params.get('view')!
      : 'model';
    renderAircraftLibrary();
    angle = defaultOrbit;
    tilt = defaultTilt;
    magnification = defaultMagnification;
  }
  if (key === 'scenarios') scenarioInspector.readParams(params);
  showTab(key);
}

bindTabs(
  tabs,
  () => tab,
  (id) => {
    showTab(id);
    writeLocation(true);
  },
);
window.addEventListener('popstate', readLocation);
const resize = new ResizeObserver(renderAircraft);
resize.observe($('aircraft-stage'));

readLocation();
