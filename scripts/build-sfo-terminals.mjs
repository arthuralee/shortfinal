import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { round, toLocal } from './sfo-coordinates.mjs';

const snapshot = JSON.parse(
  await readFile(
    resolve(import.meta.dirname, 'data/sfo-faa-terminal-footprints.geojson'),
    'utf8',
  ),
);
const heights = new Map([
  [713, 16],
  [714, 29],
  [726, 17],
  [818, 19],
  [963, 17],
  [964, 16],
  [965, 16],
]);

function project(ring) {
  assert.deepEqual(ring[0], ring.at(-1), 'Expected a closed FAA ring');
  return ring
    .slice(0, -1)
    .map(([lon, lat]) => toLocal(lon, lat).map((value) => round(value)));
}

const buildings = snapshot.features.flatMap(({ properties, geometry }) => {
  assert.equal(properties.FAA_ID, 'SFO');
  assert.equal(properties.ICAO_ID, 'KSFO');
  assert(['Polygon', 'MultiPolygon'].includes(geometry.type));
  const id = properties.OBJECTID;
  const label =
    properties.DESIGNATOR?.toLowerCase().replaceAll(' ', '-') || 'concourse';
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map(([exterior, ...holes], index) => ({
    name: `${label}-${id}-${index}`,
    sourceId: id,
    height: heights.get(id),
    boarding: id !== 714 && id !== 965,
    footprint: project(exterior),
    holes: holes.map(project),
  }));
});
assert.deepEqual(
  new Set(buildings.map((building) => building.sourceId)),
  new Set(heights.keys()),
);

const output = resolve(
  import.meta.dirname,
  '../src/airports/sfo/scenery/terrain/sfo-faa-footprints.ts',
);
await writeFile(
  output,
  "import type {TerminalFootprint} from '../../../../render/types.ts';\n" +
    '// FAA AM_Building projected from pinned GeoJSON by scripts/build-sfo-terminals.mjs. Heights are illustrative.\n' +
    `export const SFO_FAA_TERMINALS: TerminalFootprint[]=${JSON.stringify(buildings)};\n`,
);
