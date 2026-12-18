import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const snapshot = new URL(
  './data/sfo-faa-terminal-footprints.geojson',
  import.meta.url,
);
const output = new URL(
  '../src/render/terrain/sfo-faa-footprints.ts',
  import.meta.url,
);
const { features } = JSON.parse(await readFile(snapshot, 'utf8'));
const metresPerDegree = (6378137 * Math.PI) / 180;
const latitude = 37.61858333333333;
const longitude = -122.37291666666667;
const xScale = metresPerDegree * Math.cos((latitude * Math.PI) / 180);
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
  assert.deepEqual(ring[0], ring.at(-1), 'Expected a closed FAA polygon ring');
  return ring
    .slice(0, -1)
    .map(([lon, lat]) => [
      Number(((lon - longitude) * xScale).toFixed(2)),
      Number(((latitude - lat) * metresPerDegree).toFixed(2)),
    ]);
}

const buildings = features.flatMap(({ properties, geometry }) => {
  assert.equal(properties.FAA_ID, 'SFO');
  assert.equal(properties.ICAO_ID, 'KSFO');
  const sourceId = properties.OBJECTID;
  assert(
    heights.has(sourceId),
    `Missing illustrative height for FAA building ${sourceId}`,
  );
  assert(
    ['Polygon', 'MultiPolygon'].includes(geometry.type),
    'Expected an FAA building polygon',
  );
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const label =
    properties.DESIGNATOR?.toLowerCase().replaceAll(' ', '-') || 'concourse';
  return polygons.map(([outline, ...holes], index) => ({
    name: `${label}-${sourceId}-${index}`,
    sourceId,
    height: heights.get(sourceId),
    boarding: sourceId !== 714 && sourceId !== 965,
    footprint: project(outline),
    holes: holes.map(project),
  }));
});
assert.deepEqual(
  new Set(buildings.map((building) => building.sourceId)),
  new Set(heights.keys()),
);
await writeFile(
  output,
  "import type {TerminalFootprint} from '../types.ts';\n" +
    '// FAA AM_Building projected from pinned GeoJSON by scripts/build-sfo-terminals.mjs. Heights are illustrative.\n' +
    'export const SFO_FAA_TERMINALS: TerminalFootprint[]=' +
    JSON.stringify(buildings) +
    ';\n',
);
