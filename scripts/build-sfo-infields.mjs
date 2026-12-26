import { writeFile } from 'node:fs/promises';
import { openGeometry } from './geometry.mjs';
import { sfo } from '../src/airports/sfo/airport.ts';
import {
  SFO_TAXI_PAVEMENT,
  SFO_APRON_PAVEMENT,
} from '../src/airports/sfo/scenery/terrain/sfo-pavement.ts';

const geometry = await openGeometry();
const { geos, own, read, write, union } = geometry;
try {
  const area = (rings) =>
    own(
      geos.GEOSMakeValid(
        read({ type: 'Polygon', coordinates: rings.map((r) => [...r, r[0]]) }),
      ),
    );
  const strips = Object.values(sfo.pavements).map(
    ({ start: [x, z], end: [a, b], width }) => {
      const scale = width / 2 / Math.hypot(a - x, b - z);
      const dx = (b - z) * scale,
        dz = (x - a) * scale;
      return area([
        [
          [x + dx, z + dz],
          [a + dx, b + dz],
          [a - dx, b - dz],
          [x - dx, z - dz],
        ],
      ]);
    },
  );
  const paved = union([
    ...strips,
    ...SFO_TAXI_PAVEMENT.map(area),
    ...SFO_APRON_PAVEMENT.map(area),
  ]);
  // Close small gaps where the diagram meets a simulation runway.
  const boundary = write(
    own(geos.GEOSBuffer(own(geos.GEOSBuffer(paved, 6, 3)), -5.6, 3)),
  );
  const islands = [];
  for (const [, ...holes] of boundary.type === 'Polygon'
    ? [boundary.coordinates]
    : boundary.coordinates) {
    for (const ring of holes) {
      const shape = area([ring.slice(0, -1)]);
      if (geometry.area(shape) < 150) continue;
      const simplified = own(geos.GEOSTopologyPreserveSimplify(shape, 0.5));
      islands.push(
        write(simplified)
          .coordinates[0].slice(0, -1)
          .map((point) => point.map((n) => Math.round(n * 10) / 10)),
      );
    }
  }
  await writeFile(
    new URL(
      '../src/airports/sfo/scenery/terrain/sfo-infields.ts',
      import.meta.url,
    ),
    '// Generated from FAA pavement and runway strips by scripts/build-sfo-infields.mjs.\nimport type { Point } from "../../../../simulation/types.ts";\nexport const infields: Point[][] = [\n' +
      islands.map((r) => '  ' + JSON.stringify(r) + ',').join('\n') +
      '\n];\n',
  );
} finally {
  geometry.close();
}
