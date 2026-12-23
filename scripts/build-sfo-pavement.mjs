import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openGeometry } from './geometry.mjs';
import { round, toLocal } from './sfo-coordinates.mjs';

const FAA =
  'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services';
const query = new URLSearchParams({
  where: "FAA_ID='SFO'",
  outFields: 'OBJECTID,DESIGNATOR,ICAO_ID',
  outSR: 4326,
  f: 'geojson',
});

async function layer(name, inputDir) {
  if (inputDir)
    return JSON.parse(
      await readFile(resolve(inputDir, `AM_${name}.geojson`), 'utf8'),
    );
  const response = await fetch(
    `${FAA}/AM_${name}/FeatureServer/0/query?${query}`,
    { signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok)
    throw new Error(`FAA ${name} returned HTTP ${response.status}`);
  return response.json();
}

function declaration(name, rows, annotation = '') {
  return (
    `export const ${name}${annotation}=[\n` +
    rows.map((row) => ` ${JSON.stringify(row)},\n`).join('') +
    '];\n'
  );
}

async function build(inputDir) {
  const sources = await Promise.all(
    ['Taxiway', 'Apron'].map((name) => layer(name, inputDir)),
  );
  const geometry = await openGeometry();
  const { geos, own } = geometry;
  try {
    const [taxiways, aprons] = sources.map((data) => {
      assert(
        data.features?.length && !data.exceededTransferLimit,
        'Incomplete FAA layer',
      );
      return data.features
        .sort((a, b) => a.properties.OBJECTID - b.properties.OBJECTID)
        .map(({ properties, geometry: shape }) => {
          assert.equal(properties.ICAO_ID, 'KSFO');
          const valid = own(geos.GEOSMakeValid(geometry.read(shape)));
          return {
            name: properties.DESIGNATOR,
            shape: geometry.project(valid, toLocal),
          };
        });
    });
    const dissolve = (rows) => geometry.union(rows.map(({ shape }) => shape));
    const simplify = (surface) =>
      own(geos.GEOSTopologyPreserveSimplify(surface, 0.35));
    const taxiSurface = simplify(dissolve(taxiways));
    const apronSurface = simplify(
      own(geos.GEOSDifference(dissolve(aprons), taxiSurface)),
    );

    function* polygons(surface) {
      switch (geos.GEOSGeomTypeId(surface)) {
        case geos.GEOS_POLYGON:
          yield surface;
          break;
        case geos.GEOS_MULTIPOLYGON:
        case geos.GEOS_GEOMETRYCOLLECTION:
          for (let i = 0; i < geos.GEOSGetNumGeometries(surface); i++) {
            yield* polygons(geos.GEOSGetGeometryN(surface, i));
          }
          break;
      }
    }

    function rings(surface) {
      return (
        [...polygons(surface)]
          .map((part) => ({ part, area: geometry.area(part) }))
          // Drop sub-square-metre digitizing remnants, while keeping islands as holes.
          .filter(({ area }) => area >= 1)
          .map((row) => ({ ...row, bounds: geometry.bounds(row.part) }))
          .sort(
            (a, b) =>
              b.area - a.area ||
              a.bounds[0] - b.bounds[0] ||
              a.bounds[1] - b.bounds[1] ||
              a.bounds[2] - b.bounds[2] ||
              a.bounds[3] - b.bounds[3],
          )
          .map(({ part }) =>
            geometry
              .write(part)
              .coordinates.map((ring) =>
                ring.slice(0, -1).map(([x, z]) => [round(x), round(z)]),
              ),
          )
      );
    }

    const byDesignator = new Map();
    for (const { name, shape } of taxiways) {
      if (!name || name === 'UNK' || !/^[\p{L}\p{N}]+$/u.test(name)) continue;
      const area = geometry.area(shape);
      if (area > (byDesignator.get(name)?.area ?? -1))
        byDesignator.set(name, { shape, area });
    }
    const labels = [...byDesignator.keys()]
      .sort()
      .map((name) => [
        name,
        ...geometry
          .interiorPoint(byDesignator.get(name).shape)
          .map((value) => round(value)),
      ]);

    // Sample named pavement before dissolving it. A single designator can
    // span many separate FAA polygons and long stretches between junctions.
    const repeats = [];
    for (const { name, shape } of taxiways) {
      if (!byDesignator.has(name)) continue;
      for (const part of polygons(shape)) {
        const bounds = geometry.bounds(part);
        const axis = bounds[2] - bounds[0] > bounds[3] - bounds[1] ? 0 : 1;
        const length = bounds[axis + 2] - bounds[axis];
        const count = Math.ceil(length / 110);
        for (let i = 0; i < count; i++) {
          const box = [...bounds];
          box[axis] += (length * i) / count;
          box[axis + 2] = bounds[axis] + (length * (i + 1)) / count;
          const piece =
            count === 1 ? part : own(geos.GEOSClipByRect(part, ...box));
          if (geometry.area(piece) < 150) continue;
          const [x, z] = geometry.interiorPoint(piece);
          if (
            ![...labels, ...repeats].some(
              ([id, a, b]) => id === name && Math.hypot(x - a, z - b) < 50,
            )
          )
            repeats.push([name, round(x), round(z)]);
        }
      }
    }

    const output = resolve(
      import.meta.dirname,
      '../src/airports/sfo/scenery/terrain/sfo-pavement.ts',
    );
    await writeFile(
      output,
      '// FAA Airport Diagram pavement. Generated by scripts/build-sfo-pavement.mjs.\n' +
        declaration('SFO_TAXI_PAVEMENT', rings(taxiSurface)) +
        declaration('SFO_APRON_PAVEMENT', rings(apronSurface)) +
        declaration('SFO_TAXI_LABELS', labels, ': [string, number, number][]') +
        declaration(
          'SFO_RADAR_REPEATS',
          repeats,
          ': [string, number, number][]',
        ),
    );
  } finally {
    geometry.close();
  }
}

const { values } = parseArgs({
  options: {
    'input-dir': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help)
  console.log(
    'Usage: node scripts/build-sfo-pavement.mjs [--input-dir <FAA GeoJSON directory>]',
  );
else await build(values['input-dir']);
