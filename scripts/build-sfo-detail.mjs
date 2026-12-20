import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  geographicBounds,
  originLat,
  originLon,
  round,
} from './sfo-coordinates.mjs';
import {
  alignmentPreview,
  baseTiles,
  clamp,
  exportUrl,
  loadImage,
  projectedExport,
  raw,
  rawImage,
  scenery,
  smoothstep,
  textureRecord,
  textures,
  usgsImagery,
  worldCrop,
} from './sfo-imagery.mjs';

const cdfwImagery =
  'https://gis.wildlife.ca.gov/images/rest/services/Base_Remote_Sensing/NAIP_2022/ImageServer';
const directory = resolve(raw, 'detail');
const layers = [
  ['sfo-detail-apron', [-1540, -350, -345, 915], [1594, 1687], 96, 89],
  ['sfo-detail-threshold', [500, 95, 1530, 948], [1374, 1138], 86, 90],
  ['sfo-detail-intersection', [-505, -410, 665, 350], [1560, 1014], 96, 89],
];

function baseCrop(base, [xMin, zMin, xMax, zMax], width, height) {
  const data = Buffer.alloc(width * height * 3);
  const stride = width * 3;
  for (const { image, bounds } of base) {
    const west = Math.max(bounds[0], xMin);
    const east = Math.min(bounds[2], xMax);
    if (west >= east) continue;
    const left = Math.round(((west - xMin) / (xMax - xMin)) * width);
    const right = Math.round(((east - xMin) / (xMax - xMin)) * width);
    const strip = worldCrop(
      image,
      bounds,
      [west, zMin, east, zMax],
      right - left,
      height,
    );
    const stripStride = (right - left) * 3;
    for (let y = 0; y < height; y++) {
      strip.copy(
        data,
        y * stride + left * 3,
        y * stripStride,
        (y + 1) * stripStride,
      );
    }
  }
  return data;
}

async function buildTile(
  layer,
  base,
  { service, identifier, california, offline },
) {
  const [name, bounds, [width, height], feather, quality] = layer;
  const [xMin, zMin, xMax, zMax] = bounds;
  const [west, south, east, north] = geographicBounds(bounds);
  const size = [Math.round((height * (east - west)) / (north - south)), height];
  const url = exportUrl(
    service + (california ? '/exportImage' : '/export'),
    bounds,
    size,
    {
      f: 'json',
      format: 'jpg',
      compressionQuality: 95,
    },
  );
  const { pixels, retrieved } = await projectedExport({
    directory,
    stem: `${identifier}-${name}`,
    url,
    offline,
    bounds,
    width,
    height,
    timeout: 35_000,
  });

  // Match broad colour differences to the base and retain the fine imagery detail.
  const oldPixels = baseCrop(base, bounds, width, height);
  const blur = (data) =>
    rawImage(data, width, height).blur(16).raw().toBuffer();
  const [baseLow, detailLow] = await Promise.all([
    blur(oldPixels),
    blur(pixels),
  ]);
  const rgba = Buffer.alloc(width * height * 4);
  const preview = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const distanceZ =
      (Math.min(y, height - 1 - y) / (height - 1)) * (zMax - zMin);
    for (let x = 0; x < width; x++) {
      const distanceX =
        (Math.min(x, width - 1 - x) / (width - 1)) * (xMax - xMin);
      const alpha = Math.round(
        255 * smoothstep(Math.min(distanceX, distanceZ) / feather),
      );
      const i = (y * width + x) * 3;
      const j = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const delta = clamp(baseLow[i + c] - detailLow[i + c], -26, 26);
        const color = clamp(pixels[i + c] + delta, 0, 255);
        rgba[j + c] = color;
        preview[i + c] = Math.round(
          (color * alpha + oldPixels[i + c] * (255 - alpha)) / 255,
        );
      }
      rgba[j + 3] = alpha;
    }
  }

  await alignmentPreview(
    rawImage(preview, width, height),
    bounds,
    620,
    720,
    resolve(directory, name + '-qa.jpg'),
    91,
  );
  const bytes = await rawImage(rgba, width, height, 4)
    .webp({ quality, alphaQuality: 84, effort: 6 })
    .toBuffer();
  return {
    name,
    bytes,
    retrieved,
    record: {
      ...textureRecord(name, bounds, width, height, bytes),
      metersPerTexel: round((xMax - xMin) / width, 3),
      edgeFeatherMeters: feather,
      embeddedAlpha: true,
      source: identifier,
    },
  };
}

async function build(offline, california) {
  const service = california ? cdfwImagery : usgsImagery;
  const identifier = california ? 'cdfw2022' : 'usgs';
  await mkdir(directory, { recursive: true });
  const base = await Promise.all(
    baseTiles.map(async ([name, bounds]) => ({
      bounds,
      image: await loadImage(resolve(textures, name + '.webp')),
    })),
  );
  const tiles = await Promise.all(
    layers.map((layer) =>
      buildTile(layer, base, { service, identifier, california, offline }),
    ),
  );
  const records = tiles.map(({ record }) => record);
  const source = {
    agency: california
      ? 'USDA National Agriculture Imagery Program; California Department of Fish and Wildlife'
      : 'USDA National Agriculture Imagery Program; USGS National Map',
    serviceUrl: service,
    retrieved: tiles
      .map(({ retrieved }) => retrieved ?? '2026-12-14')
      .sort()
      .at(-1),
    acquisition: california
      ? '2022'
      : 'Exact SFO image acquisition dates not verified.',
    license: 'Public Domain (underlying USDA imagery)',
    licenseUrl: california
      ? 'https://catalog.data.gov/dataset/national-agriculture-imagery-program-naip-imagery'
      : 'https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map',
    originLat,
    originLon,
    horizontalReference:
      'Local equirectangular meters based on WGS84 radius and longitude scale at origin, x east, z south; export EPSG:4326 corrected to returned extent',
    totalBytes: records.reduce((sum, record) => sum + record.bytes, 0),
  };

  for (const { name, bytes } of tiles)
    await writeFile(resolve(textures, name + '.webp'), bytes);
  await writeFile(
    resolve(scenery, 'sfo-detail.ts'),
    '// Generated by scripts/build-sfo-detail.mjs. Alpha is already feathered.\n' +
      `export const SFO_DETAIL_SOURCE=${JSON.stringify(source, null, 2)};\n` +
      `export const SFO_DETAIL=${JSON.stringify(records, null, 2)};\n`,
  );
  console.log(JSON.stringify(records, null, 2));
  console.log('Total bytes:', source.totalBytes);
}

const { values } = parseArgs({
  options: {
    offline: { type: 'boolean' },
    ca: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help)
  console.log('Usage: node scripts/build-sfo-detail.mjs [--offline] [--ca]');
else await build(values.offline, values.ca);
