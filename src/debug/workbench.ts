import { airportArt } from './airport-art.ts';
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
import { $, element, setFacts } from './dom.ts';
import { createAirportPlan } from './airport-plan.ts';

interface AssetItem {
  id: string;
  name: string;
  thumb?: string;
  icon?: string;
  detail?: string;
}
interface TextureMetadata {
  url: string;
  width?: number;
  height?: number;
}

const formatSize = (bytes) =>
  `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KiB`;
const imageDimensions = (width, height) => `${width} × ${height} px`;

const sceneTextures: TextureMetadata[] = [
  ...[...airportArt.values()].flatMap(({ tiles }) => tiles),
  { url: '/terrain/qwantani-dusk.webp' },
  { url: '/terrain/hangar-light.webp' },
];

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
let atlasUrl: string;
const modelCache = new Map<string, ReturnType<typeof readModel>>();
const previewCache = new Map<string, Promise<HTMLImageElement>>();

const airportPlan = createAirportPlan(() => writeLocation());
const scenarioInspector = createScenarioInspector(() => writeLocation());
const radioTests = createRadioTests();

function addGroup<T extends AssetItem>(
  list: HTMLElement,
  title: string,
  items: T[],
  selected: string,
  select: (item: T) => void,
) {
  const group = element('div', null, 'asset-group');
  list.append(element('h3', title), group);
  for (const item of items) {
    const button = element('button', null, 'asset-button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(selected === item.id));
    button.dataset.key = item.id;
    if (item.thumb) {
      const thumbnail = element('img', null, 'thumb');
      thumbnail.src = item.thumb;
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';
      button.append(thumbnail);
    } else {
      const icon = element('span', item.icon, 'thumb thumb-text');
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon);
    }
    const label = element('span');
    label.append(element('span', item.name, 'asset-name'));
    if (item.detail) label.append(element('span', item.detail, 'asset-detail'));
    button.append(label);
    button.addEventListener('click', () => {
      for (const other of list.querySelectorAll('button'))
        other.setAttribute('aria-pressed', String(other === button));
      select(item);
    });
    group.append(button);
  }
}

function setNotice(id, message) {
  const notice = $(id);
  notice.textContent = message;
  notice.hidden = !message;
}

function setImageScale(button, scroll, actual) {
  $(button).setAttribute('aria-pressed', String(actual));
  $(scroll).classList.toggle('actual', actual);
  $(scroll).scrollTo(0, 0);
}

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
  $('orbit-toolbar').hidden = !['model', 'preview', 'fallback'].includes(mode);
  $<HTMLButtonElement>('orbit-top').disabled = !['model', 'preview'].includes(
    mode,
  );
  $('zoom-in').hidden = $('zoom-out').hidden = mode === 'fallback';
  $('orbit-hint').textContent =
    mode === 'model' ? 'Drag to orbit' : 'Drag to rotate';
  const label = {
    model: 'Live 3D',
    preview: 'Rendered preview',
    fallback: 'Procedural drawing',
    atlas: 'Source texture',
  }[mode];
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
    const sheet = await previewCache.get(plane.key);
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
  if (!atlas[index]) return;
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
  const hasAtlas = Boolean(plane.legacyModel || plane.textureUrl);
  aircraftMode = mode === 'atlas' && !hasAtlas ? 'model' : mode;
  $('show-atlas').hidden = !hasAtlas;
  releaseAtlas();
  $('carrier').textContent = plane.carrier;
  $('aircraft-title').textContent = plane.name;
  $<HTMLAnchorElement>('aircraft-file').href = plane.url;
  const facts = [
    ['Aircraft type', plane.type],
    ['Model file', plane.url.split('/').pop()],
  ];
  if (plane.textureUrl)
    facts.push(['Livery file', plane.textureUrl.split('/').pop()]);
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

  if (aircraftMode === 'atlas') {
    try {
      if (plane.textureUrl) {
        const file = await fetchAsset(plane.textureUrl, 'default').then((res) =>
          res.blob(),
        );
        if (request !== modelRequest) return;
        atlas = [[plane.textureUrl.split('/').pop(), file]];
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
        const model = await modelCache.get(plane.key);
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
      $('aircraft-status').textContent = error.message;
    }
    return;
  }

  try {
    const { createAircraftInspector } = await import('../render/tower-3d.ts');
    if (request !== modelRequest) return;
    viewer ??= createAircraftInspector($<HTMLCanvasElement>('model-view'), {
      studio: true,
    });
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
    await showRenderedPreview(plane, request, error.message);
  }
}

function selectPlane(plane, mode) {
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

function moveCamera(heading, elevation = tilt) {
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
function setMagnification(level) {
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
  let drag;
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
  if (visibleAircraftMode !== 'model') return;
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
    if (tab === 'aircraft' && aircraftMode === 'model')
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
  for (const [label, legacy] of [
    ['Original models', true],
    ['Equipment & liveries', false],
  ] as const) {
    const items = matching.filter((plane) => !!plane.legacyModel === legacy);
    if (!items.length) continue;
    addGroup(
      list,
      label,
      items.map((plane) => ({
        id: plane.key,
        name: plane.name,
        icon: plane.code.split(' · ')[0],
        detail: legacy
          ? plane.carrier
          : [plane.carrier, plane.code].join(' · '),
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

function showTab(key) {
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
  } else if (tab === 'aircraft') {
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
  const requested = params.get('tab');
  const key = tabs.includes(requested) ? requested : 'airports';
  if (key === 'airports') airportPlan.readParams(params);
  if (key === 'aircraft') {
    currentPlane =
      aircraft.find((plane) => plane.key === params.get('aircraft')) ??
      aircraft[0];
    aircraftMode = modes.includes(params.get('view'))
      ? params.get('view')
      : 'model';
    renderAircraftLibrary();
    angle = defaultOrbit;
    tilt = defaultTilt;
    magnification = defaultMagnification;
  }
  if (key === 'scenarios') scenarioInspector.readParams(params);
  showTab(key);
}

for (const [index, id] of tabs.entries()) {
  const button = $('tab-' + id);
  button.addEventListener('click', () => {
    if (tab === id) return;
    showTab(id);
    writeLocation(true);
  });
  button.addEventListener('keydown', (event) => {
    const target = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = $('tab-' + tabs[target]);
    next.focus();
    next.click();
  });
}

window.addEventListener('popstate', readLocation);
const resize = new ResizeObserver(renderAircraft);
resize.observe($('aircraft-stage'));

async function fetchAsset(url: string, cache: RequestCache) {
  const response = await fetch(url, {
    cache,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`);
  return response;
}

async function readModel(url: string, cache: RequestCache = 'default') {
  const response = await fetchAsset(url, cache);
  const buffer = await response.arrayBuffer();
  const header = new DataView(buffer);
  if (
    buffer.byteLength < 20 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== buffer.byteLength
  ) {
    throw new Error('Invalid GLB 2 header or file length.');
  }

  const jsonLength = header.getUint32(12, true);
  const binHeader = 20 + jsonLength;
  if (
    header.getUint32(16, true) !== 0x4e4f534a ||
    binHeader > buffer.byteLength
  ) {
    throw new Error('Invalid GLB JSON chunk.');
  }
  const model = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)),
  );
  if (!model.meshes?.length) throw new Error('No meshes found in the GLB.');

  const binStart = binHeader + 8;
  const binLength =
    binStart <= buffer.byteLength &&
    header.getUint32(binHeader + 4, true) === 0x004e4942
      ? header.getUint32(binHeader, true)
      : 0;
  const embedded = (model.images ?? []).filter(
    (image) => image.bufferView !== undefined,
  );
  const images = embedded.map((image) => {
    const view = model.bufferViews?.[image.bufferView];
    const offset = view?.byteOffset ?? 0;
    if (
      !view ||
      view.buffer !== 0 ||
      offset < 0 ||
      view.byteLength <= 0 ||
      offset + view.byteLength > binLength ||
      binStart + binLength > buffer.byteLength
    ) {
      throw new Error('Invalid buffer range for an embedded image.');
    }
    return new Blob(
      [new Uint8Array(buffer, binStart + offset, view.byteLength)],
      { type: image.mimeType },
    );
  });
  return {
    size: buffer.byteLength,
    meshes: model.meshes.length,
    images,
    names: embedded.map((image, index) => image.name || `Image ${index + 1}`),
  };
}

async function checkTexture(item: TextureMetadata) {
  const response = await fetchAsset(item.url, 'no-store');
  const file = await response.blob();
  const bitmap = await createImageBitmap(file);
  const dimensions = imageDimensions(bitmap.width, bitmap.height);
  const correct =
    (!item.width || item.width === bitmap.width) &&
    (!item.height || item.height === bitmap.height);
  bitmap.close();
  if (!correct)
    throw new Error(
      `${dimensions}; expected ${imageDimensions(item.width, item.height)}.`,
    );
  return `${dimensions} · ${formatSize(file.size)}`;
}

async function checkModel(url: string) {
  const model = await readModel(url, 'no-store');
  for (const image of model.images) {
    const bitmap = await createImageBitmap(image);
    bitmap.close();
  }
  return `GLB 2 · ${model.meshes} meshes · ${model.images.length} embedded images · ${formatSize(model.size)}`;
}

function checkWebGL() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) throw new Error('This browser could not create a WebGL 2 context.');
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return `Available · maximum texture size ${limit.toLocaleString()} px`;
}

function check(label: string, run: () => Promise<string> | string) {
  const row = element('tr');
  const state = element('td', 'Ready', 'check-result');
  const detail = element('td', '—');
  row.append(element('td', label), state, detail);
  $('checks-list').append(row);
  return { label, run, state, detail };
}
const checks = [
  check('WebGL 2', checkWebGL),
  ...sceneTextures.map((item) => check(item.url, () => checkTexture(item))),
  ...[...new Set(aircraft.map((plane) => plane.url))].map((url) =>
    check(url, () => checkModel(url)),
  ),
  ...[
    ...new Set(aircraft.map((plane) => plane.textureUrl).filter(Boolean)),
  ].map((url) => check(url, () => checkTexture({ url }))),
];
let report = '';

$<HTMLButtonElement>('run-checks').addEventListener('click', async () => {
  $<HTMLButtonElement>('run-checks').disabled = $<HTMLButtonElement>(
    'copy-report',
  ).disabled = true;
  $<HTMLTextAreaElement>('check-report').hidden = true;
  $('checks-status').textContent = 'Running checks…';
  const results = [];
  for (let offset = 0; offset < checks.length; offset += 6) {
    results.push(
      ...(await Promise.all(
        checks
          .slice(offset, offset + 6)
          .map(async ({ label, run, state, detail }) => {
            state.textContent = 'Running';
            state.className = 'check-result';
            detail.textContent = '—';
            let passed = false;
            try {
              detail.textContent = await run();
              passed = true;
            } catch (error) {
              detail.textContent = error.message;
            }
            state.textContent = passed ? 'Pass' : 'Fail';
            state.classList.add(passed ? 'pass' : 'fail');
            return {
              passed,
              line: `${state.textContent} | ${label} | ${detail.textContent}`,
            };
          }),
      )),
    );
  }
  const passed = results.filter((result) => result.passed).length;
  $('checks-status').textContent =
    `${passed} of ${results.length} checks passed.`;
  report = [
    'Short Final debug report',
    new Date().toISOString(),
    navigator.userAgent,
    ...results.map((result) => result.line),
  ].join('\n');
  $<HTMLTextAreaElement>('check-report').value = report;
  $<HTMLButtonElement>('run-checks').disabled = $<HTMLButtonElement>(
    'copy-report',
  ).disabled = false;
});

$<HTMLButtonElement>('copy-report').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(report);
    $('checks-status').textContent = 'Diagnostic report copied.';
  } catch {
    const field = $<HTMLTextAreaElement>('check-report');
    field.hidden = false;
    field.focus();
    field.select();
    $('checks-status').textContent = 'Diagnostic report selected for copying.';
  }
});

readLocation();
