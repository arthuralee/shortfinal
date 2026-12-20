import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { geographicBounds } from './sfo-coordinates.mjs';

export const root = resolve(import.meta.dirname, '..');
export const raw = resolve(root, 'raw');
export const textures = resolve(root, 'public/terrain');
export const scenery = resolve(root, 'src/airports/sfo/scenery/terrain');
export const usgsImagery =
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer';
export const baseTiles = [
  ['sfo-northwest', [-3700, -2400, -700, 1800], 74],
  ['sfo-airfield', [-700, -2400, 2300, 1800], 81],
];
const runwayAxes = [
  [
    [-1805, -1128],
    [1390, 561],
  ],
  [
    [-1779, -856],
    [1284, 764],
  ],
  [
    [-716, 1362],
    [512, -973],
  ],
  [
    [-882, 1187],
    [203, -878],
  ],
];

export function exportUrl(service, bounds, size, options) {
  const query = new URLSearchParams({
    bbox: geographicBounds(bounds).join(','),
    bboxSR: '4326',
    imageSR: '4326',
    size: size.join(','),
    ...options,
  });
  return `${service}?${query}`;
}

export async function fetchResource(url, timeout) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response;
}

export function clamp(value, lower, upper) {
  return Math.max(lower, Math.min(upper, value));
}

export function smoothstep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export async function loadImage(input, alpha = false) {
  const decoded = sharp(input).toColourspace('srgb');
  return (alpha ? decoded.ensureAlpha() : decoded.removeAlpha())
    .raw()
    .toBuffer({ resolveWithObject: true });
}

export function rawImage(data, width, height, channels = 3) {
  return sharp(data, { raw: { width, height, channels } });
}

function sinc(x) {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

function sampleWeights(start, end, count, limit, cubic) {
  const step = (end - start) / count;
  const scale = Math.max(1, step);
  const radius = (cubic ? 2 : 3) * scale;
  return Array.from({ length: count }, (_, output) => {
    const center = start + (output + 0.5) * step - 0.5;
    const indexes = [];
    const weights = [];
    for (
      let input = Math.max(0, Math.ceil(center - radius));
      input < Math.min(limit, center + radius);
      input++
    ) {
      const x = Math.abs(input - center) / scale;
      const weight = cubic
        ? x < 1
          ? (1.5 * x - 2.5) * x * x + 1
          : ((-0.5 * x + 2.5) * x - 4) * x + 2
        : sinc(x) * sinc(x / 3);
      indexes.push(input);
      weights.push(weight);
    }
    const total = weights.reduce((sum, value) => sum + value, 0);
    return { indexes, weights: weights.map((weight) => weight / total) };
  });
}

// Filter a fractional crop in two passes. Integer crops would shift the
// georeferenced texture relative to the world bounds by part of a source pixel.
export function resample(
  { data, info },
  [left, top, right, bottom],
  width,
  height,
  cubic = false,
) {
  const { width: sourceWidth, height: sourceHeight, channels } = info;
  const columns = sampleWeights(left, right, width, sourceWidth, cubic);
  const rows = sampleWeights(top, bottom, height, sourceHeight, cubic);
  const firstRow = rows[0].indexes[0];
  const lastRow = rows.at(-1).indexes.at(-1);
  const stride = width * channels;
  const horizontal = new Float32Array((lastRow - firstRow + 1) * stride);
  for (let y = firstRow; y <= lastRow; y++) {
    const rowOffset = (y - firstRow) * stride;
    for (let x = 0; x < width; x++) {
      const { indexes, weights } = columns[x];
      for (let i = 0; i < indexes.length; i++) {
        const input = (y * sourceWidth + indexes[i]) * channels;
        const output = rowOffset + x * channels;
        const weight = weights[i];
        const alpha = channels === 4 ? data[input + 3] / 255 : 1;
        for (let c = 0; c < 3; c++)
          horizontal[output + c] += data[input + c] * weight * alpha;
        if (channels === 4) horizontal[output + 3] += data[input + 3] * weight;
      }
    }
  }

  const result = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    const { indexes, weights } = rows[y];
    for (let x = 0; x < stride; x += channels) {
      let alpha = 255;
      if (channels === 4) {
        alpha = 0;
        for (let i = 0; i < indexes.length; i++) {
          alpha +=
            horizontal[(indexes[i] - firstRow) * stride + x + 3] * weights[i];
        }
        result[y * stride + x + 3] = Math.round(clamp(alpha, 0, 255));
      }
      for (let c = 0; c < 3; c++) {
        let value = 0;
        for (let i = 0; i < indexes.length; i++) {
          value +=
            horizontal[(indexes[i] - firstRow) * stride + x + c] * weights[i];
        }
        result[y * stride + x + c] =
          alpha > 0 ? Math.round(clamp((value * 255) / alpha, 0, 255)) : 0;
      }
    }
  }
  return result;
}

export function worldCrop(image, bounds, crop, width, height) {
  const [left, top, right, bottom] = bounds;
  const { width: sourceWidth, height: sourceHeight } = image.info;
  return resample(
    image,
    [
      ((crop[0] - left) / (right - left)) * sourceWidth,
      ((crop[1] - top) / (bottom - top)) * sourceHeight,
      ((crop[2] - left) / (right - left)) * sourceWidth,
      ((crop[3] - top) / (bottom - top)) * sourceHeight,
    ],
    width,
    height,
    true,
  );
}

export async function projectedExport({
  directory,
  stem,
  url,
  offline,
  bounds,
  width,
  height,
  timeout,
}) {
  const jpg = resolve(directory, stem + '.jpg');
  const metadata = resolve(directory, stem + '.json');
  if (!offline) {
    const { href, ...description } = await (
      await fetchResource(url, timeout)
    ).json();
    if (!href || !description.extent)
      throw new Error(`ArcGIS did not return an image and bounds for ${stem}`);
    const image = await fetchResource(new URL(href, url), timeout);
    await writeFile(jpg, Buffer.from(await image.arrayBuffer()));
    await writeFile(
      metadata,
      JSON.stringify(
        { ...description, retrieved: new Date().toISOString().slice(0, 10) },
        null,
        2,
      ) + '\n',
    );
  }
  const { extent, retrieved } = JSON.parse(await readFile(metadata, 'utf8'));
  const image = await loadImage(jpg);
  const [west, south, east, north] = geographicBounds(bounds);
  const { width: sourceWidth, height: sourceHeight } = image.info;
  const x = (lon) =>
    ((lon - extent.xmin) / (extent.xmax - extent.xmin)) * sourceWidth;
  const y = (lat) =>
    ((extent.ymax - lat) / (extent.ymax - extent.ymin)) * sourceHeight;
  const crop = [x(west), y(north), x(east), y(south)];
  const size = [sourceWidth, sourceHeight];
  if (
    crop.some(
      (p, i) => !Number.isFinite(p) || p < -0.02 || p > size[i % 2] + 0.02,
    )
  ) {
    throw new Error(
      `Requested crop lies outside the ArcGIS bounds for ${stem}: ${crop.join(', ')}`,
    );
  }
  const clipped = crop.map((p, i) => clamp(p, 0, size[i % 2]));
  return { pixels: resample(image, clipped, width, height), retrieved };
}

export async function alignmentPreview(
  image,
  bounds,
  width,
  height,
  path,
  quality,
) {
  const [xMin, zMin, xMax, zMax] = bounds;
  const base = await image
    .resize({ width, height, fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true });
  const point = ([x, z]) =>
    [
      ((x - xMin) / (xMax - xMin)) * base.info.width,
      ((z - zMin) / (zMax - zMin)) * base.info.height,
    ].join(' ');
  const lines = runwayAxes.map(
    (axis) => `<path d="M ${point(axis[0])} L ${point(axis[1])}"/>`,
  );
  const overlay = Buffer.from(
    `<svg width="${base.info.width}" height="${base.info.height}" xmlns="http://www.w3.org/2000/svg"><g stroke="#f74b1c" fill="none">${lines.join('')}</g></svg>`,
  );
  await sharp(base.data)
    .composite([{ input: overlay }])
    .jpeg({ quality })
    .toFile(path);
}

export function textureRecord(name, bounds, width, height, bytes) {
  const [xMin, zMin, xMax, zMax] = bounds;
  return {
    url: `/terrain/${name}.webp`,
    xMin,
    xMax,
    zMin,
    zMax,
    width,
    height,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
