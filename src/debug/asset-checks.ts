import { airportArt } from './airport-art.ts';
import { fleet as aircraft } from './fleet-catalog.ts';
import { $, element } from './dom.ts';
interface TextureMetadata {
  url: string;
  width?: number;
  height?: number;
}

const formatSize = (bytes: number) =>
  `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KiB`;
export const imageDimensions = (
  width: number | undefined,
  height: number | undefined,
) => `${width} × ${height} px`;

const sceneTextures: TextureMetadata[] = [
  ...[...airportArt.values()].flatMap(({ tiles }) => tiles),
  { url: '/terrain/qwantani-dusk.webp' },
  { url: '/terrain/hangar-light.webp' },
];

export async function fetchAsset(url: string, cache: RequestCache) {
  const response = await fetch(url, {
    cache,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${url}`);
  return response;
}

export async function readModel(url: string, cache: RequestCache = 'default') {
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
  const model: {
    meshes?: unknown[];
    images?: { name?: string; bufferView?: number; mimeType?: string }[];
    bufferViews?: { buffer: number; byteLength: number; byteOffset?: number }[];
  } = JSON.parse(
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
    const view = model.bufferViews?.[image.bufferView!];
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
    ...new Set(
      aircraft
        .map((plane) => plane.textureUrl)
        .filter((url) => url !== undefined),
    ),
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
              detail.textContent =
                error instanceof Error ? error.message : String(error);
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
