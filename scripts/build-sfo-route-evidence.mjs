import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { round, toLocal } from './sfo-coordinates.mjs';

const airportMaps =
  'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services';
const query = new URLSearchParams({
  where: "FAA_ID='SFO'",
  outFields: 'OBJECTID,DESIGNATOR,ICAO_ID',
  outSR: 4326,
  f: 'geojson',
});
const { values } = parseArgs({
  options: { 'input-dir': { type: 'string' } },
});

async function layer(name) {
  const layerName = 'AM_' + name;
  let source;
  if (values['input-dir']) {
    source = await readFile(
      resolve(values['input-dir'], layerName + '.geojson'),
      'utf8',
    );
  } else {
    const response = await fetch(
      `${airportMaps}/${layerName}/FeatureServer/0/query?${query}`,
      { signal: AbortSignal.timeout(30_000) },
    );
    assert.ok(response.ok, `${layerName} returned HTTP ${response.status}`);
    source = await response.text();
  }
  const { features, exceededTransferLimit } = JSON.parse(source);
  assert.ok(
    features?.length && !exceededTransferLimit,
    `Incomplete ${layerName}`,
  );
  return features.sort((a, b) => a.properties.OBJECTID - b.properties.OBJECTID);
}

const kinds = ['Taxiway', 'Apron', 'Runway'];
const layers = await Promise.all(kinds.map(layer));
const evidence = layers.flatMap((features, index) =>
  features.flatMap(({ properties, geometry }) => {
    assert.equal(properties.ICAO_ID, 'KSFO');
    assert.ok(['Polygon', 'MultiPolygon'].includes(geometry.type));
    const name = index === 0 ? properties.DESIGNATOR : kinds[index];
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.coordinates;
    return polygons.map((rings) => [
      name,
      rings.map((ring) =>
        ring
          .slice(0, -1)
          .map(([lon, lat]) =>
            toLocal(lon, lat).map((coordinate) => round(coordinate, 1)),
          ),
      ),
    ]);
  }),
);
await writeFile(
  new URL(
    '../src/airports/sfo/__tests__/faa-route-evidence.json',
    import.meta.url,
  ),
  '[\n' +
    evidence.map((polygon) => '  ' + JSON.stringify(polygon)).join(',\n') +
    '\n]\n',
);
