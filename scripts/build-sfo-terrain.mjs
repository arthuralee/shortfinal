import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fromFile } from 'geotiff';
import { geographicBounds } from './sfo-coordinates.mjs';
import {
  alignmentPreview,
  baseTiles,
  clamp,
  exportUrl,
  fetchResource,
  projectedExport,
  raw,
  rawImage,
  scenery,
  smoothstep,
  textureRecord,
  textures,
  usgsImagery,
} from './sfo-imagery.mjs';

const demService =
  'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';
const bounds = [-3700, -2400, 2300, 1800];
const thresholds = [
  [-2400, -1700],
  [-1400, -2000],
  [-900, -2200],
  [-550, -1950],
  [250, -1770],
  [850, -1350],
  [1800, -1230],
];

function flatTerrainEdge(z) {
  const end = thresholds.findIndex(([limit]) => limit >= z);
  if (end === 0) return thresholds[0][1];
  const [[z0, x0], [z1, x1]] = thresholds.slice(end - 1, end + 1);
  return x0 + ((z - z0) / (z1 - z0)) * (x1 - x0);
}

async function loadElevation(offline) {
  const path = resolve(raw, 'sfo-3dep.tif');
  if (!offline) {
    const url = exportUrl(demService, bounds, [384, 269], {
      format: 'tiff',
      pixelType: 'F32',
      interpolation: 'RSP_BilinearInterpolation',
      f: 'image',
    });
    await writeFile(
      path,
      Buffer.from(await (await fetchResource(url, 50_000)).arrayBuffer()),
    );
  }

  const tiff = await fromFile(path);
  try {
    const image = await tiff.getImage();
    const width = image.getWidth();
    const height = image.getHeight();
    const [west, south, east, north] = image.getBoundingBox();
    const [values] = await image.readRasters({ samples: [0] });
    const isPoint = image.getGeoKeys()?.GTRasterTypeGeoKey === 2;
    const pixelOffset = isPoint ? 0 : 0.5;
    const sample = (x, y) => {
      const value = values[y * width + x];
      return Number.isFinite(value) && value > -25 && value < 1000 ? value : 0;
    };

    const [xMin, zMin, xMax, zMax] = bounds;
    const columns = 121;
    const rows = 85;
    const payload = Buffer.alloc(rows * columns * 2);
    let peakMeters = 0;
    for (let row = 0; row < rows; row++) {
      const z = zMin + row * 50;
      const edge = flatTerrainEdge(z);
      for (let col = 0; col < columns; col++) {
        const x = xMin + col * 50;
        const [lon, lat] = geographicBounds([x, z, x, z]);
        const u = clamp(
          ((lon - west) / (east - west)) * width - pixelOffset,
          0,
          width - 1.001,
        );
        const v = clamp(
          ((north - lat) / (north - south)) * height - pixelOffset,
          0,
          height - 1.001,
        );
        const i = Math.floor(u);
        const j = Math.floor(v);
        const fx = u - i;
        const fz = v - j;
        const top = (1 - fx) * sample(i, j) + fx * sample(i + 1, j);
        const bottom = (1 - fx) * sample(i, j + 1) + fx * sample(i + 1, j + 1);
        const elevation = (1 - fz) * top + fz * bottom;
        // Blend the hills west of the airfield into the simulation's flat datum.
        const metres =
          Math.max(0, elevation - 3) * smoothstep((edge - x) / 400);
        peakMeters = Math.max(peakMeters, metres);
        payload.writeUInt16LE(
          Math.round(metres * 10),
          (row * columns + col) * 2,
        );
      }
    }
    return {
      payload,
      info: {
        xMin,
        xMax,
        zMin,
        zMax,
        columns,
        rows,
        scale: 0.1,
        peakMeters,
        encoding: 'uint16le-base64',
      },
    };
  } finally {
    await tiff.close();
  }
}

async function build(offline) {
  await Promise.all([
    mkdir(raw, { recursive: true }),
    mkdir(textures, { recursive: true }),
  ]);
  const tiles = await Promise.all(
    baseTiles.map(async ([name, bounds, quality]) => {
      const width = 1875;
      const height = 2625;
      const url = exportUrl(usgsImagery + '/export', bounds, [2304, 3226], {
        format: 'jpg',
        compressionQuality: 86,
        f: 'json',
      });
      const { pixels } = await projectedExport({
        directory: raw,
        stem: name,
        url,
        offline,
        bounds,
        width,
        height,
        timeout: 50_000,
      });
      const image = rawImage(pixels, width, height);
      const bytes = await image.clone().webp({ quality, effort: 6 }).toBuffer();
      await alignmentPreview(
        image,
        bounds,
        600,
        840,
        resolve(raw, name + '-alignment.jpg'),
        75,
      );
      return {
        name,
        bytes,
        record: textureRecord(name, bounds, width, height, bytes),
      };
    }),
  );
  const { payload, info } = await loadElevation(offline);
  const images = tiles.map(({ record }) => record);
  for (const { name, bytes } of tiles)
    await writeFile(resolve(textures, name + '.webp'), bytes);
  await writeFile(
    resolve(scenery, 'sfo-terrain.ts'),
    '// Generated with scripts/build-sfo-terrain.mjs. See SFO-TERRAIN.md.\n' +
      `export const SFO_ORTHO=${JSON.stringify(images, null, 2)};\n` +
      `export const SFO_DEM=${JSON.stringify(info, null, 2)};\n` +
      `const heights="${payload.toString('base64')}";\n` +
      `let decoded: DataView | undefined;
export function elevationAt(x:number,z:number){
 const m=SFO_DEM;
 if(x<m.xMin||x>m.xMax||z<m.zMin||z>m.zMax)return 0;
 if(!decoded){
  const bytes=Uint8Array.from(atob(heights),c=>c.charCodeAt(0));
  decoded=new DataView(bytes.buffer);
 }
 const u=(x-m.xMin)/(m.xMax-m.xMin)*(m.columns-1);
 const v=(z-m.zMin)/(m.zMax-m.zMin)*(m.rows-1);
 const i=Math.min(m.columns-2,Math.floor(u)),j=Math.min(m.rows-2,Math.floor(v));
 const data=decoded;
 const h=(a:number,b:number)=>data.getUint16((b*m.columns+a)*2,true)*m.scale;
 return (1-(v-j))*((1-(u-i))*h(i,j)+(u-i)*h(i+1,j))+(v-j)*((1-(u-i))*h(i,j+1)+(u-i)*h(i+1,j+1));
}
`,
  );
  console.log(JSON.stringify({ images, dem: info }, null, 2));
}

const { values } = parseArgs({
  options: {
    offline: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help)
  console.log('Usage: node scripts/build-sfo-terrain.mjs [--offline]');
else await build(values.offline);
