import assert from 'node:assert/strict';
import { liveries } from '../../aircraft/catalog.ts';
import { aircraftMesh, drawAircraft } from '../aircraft-art.ts';
for (const { scheme } of Object.values(liveries)) {
  const { labels } = aircraftMesh(scheme);
  assert.ok(labels.length && labels.every((label) => label.word), scheme);
}
assert.equal(aircraftMesh('UnitedExpress').labels[0].word, 'UNITED');
assert.equal(aircraftMesh('DAL').labels[0].word, 'DELTA');
assert.equal(aircraftMesh('NEUTRAL').labels[0].word, '');
const carriers = [
  'UNITED',
  'JETBLUE',
  'DELTA',
  'AMERICAN',
  'ALASKA',
  'SOUTHWEST',
  'SPEEDBIRD',
  'LUFTHANSA',
  'CATHAY',
  'SINGAPORE',
];
for (const carrier of carriers) {
  const m = aircraftMesh(carrier);
  assert.strictEqual(m, aircraftMesh(carrier), 'local mesh should be cached');
  assert.ok(m.faces.length >= 200, carrier);
  assert.ok(
    m.faces.every((f) => f.pts.every((v) => v.every(Number.isFinite))),
    carrier,
  );
  assert.equal(m.labels.length, 2);
  assert.ok(
    m.labels.every((l) => l.word.length > 2),
    carrier,
  );
}
assert.ok(
  aircraftMesh('UNITED', 'heavy').length >
    aircraftMesh('UNITED', 'narrow').length,
);
assert.ok(
  aircraftMesh('UNITED', 'heavy').span > aircraftMesh('UNITED', 'narrow').span,
);
assert.equal(
  aircraftMesh('SINGAPORE', 'A359'),
  aircraftMesh('SINGAPORE', 'widebody'),
);
assert.notDeepEqual(
  aircraftMesh('UNITED').faces,
  aircraftMesh('JETBLUE').faces,
);
let facets = 0,
  lights = 0,
  labels = 0;
const g = {
  save() {},
  restore() {},
  translate() {},
  rotate() {},
  fillText(word) {
    assert.equal(word, 'UNITED', 'paint belongs to the equipment');
    labels++;
  },
  createRadialGradient() {
    return { addColorStop() {} };
  },
};
for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
  drawAircraft(
    g as unknown as CanvasRenderingContext2D,
    {
      id: 'arrival-1',
      callsign: 'ACA 743',
      appearance: { equipment: 'united-b787' },
      airframe: 'widebody',
      x: 0,
      y: 0,
      z: 0,
      heading,
      phase: 'rolling',
    },
    {
      project: (x, y, z) => [100 + 4 * x, 100 + 2 * z - 4 * y],
      depth: (x, y, z) => 500 - z - 0.1 * y,
      polygon: (pts, col) => {
        assert.ok(col);
        assert.ok(pts.every((p) => p.every(Number.isFinite)));
        facets++;
      },
      dot: (p, r) => {
        if (p) {
          assert.ok(p.every(Number.isFinite));
          assert.ok(r > 0);
          lights++;
        }
      },
      time: 12,
    },
  );
}
assert.ok(facets > 800);
assert.ok(lights >= 16);
assert.equal(labels, 2, 'only the visible fuselage side may carry a title');
console.log(
  'PASS: finite layered 3D mesh, airframe dimensions, individual liveries, and working views and lighting.',
);
