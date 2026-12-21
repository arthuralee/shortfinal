import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampledPath, findMerge } from '../ground/merge.ts';

test('taxi corridor pruning matches exhaustive checks at boundaries, bends and equal-priority merges', () => {
  function check(a, b) {
    const pairs = a.flatMap((x) =>
      b
        .filter((y) => Math.hypot(x.x - y.x, x.z - y.z) < 25)
        .map((y) => [x.distance, y.distance]),
    );
    const expected = pairs.sort(([x, y], [u, v]) => x + y - (u + v))[0];
    assert.deepEqual(findMerge(sampledPath(a), sampledPath(b)), expected);
  }
  const path = (x, z, dx, dz) =>
    Array.from({ length: 15 }, (_, i) => ({
      x: x + i * dx,
      z: z + i * dz,
      distance: i * 15,
    }));
  const east = path(-105, 0, 15, 0);
  for (const offset of [-25.01, -25, -24.99, 0, 24.99, 25, 25.01]) {
    check(east, path(105, offset, -15, 0));
    check(east, path(105 + offset, -105, 0, 15));
  }
  for (let i = 0; i < 200; i++) {
    const a = path(0, 0, 15, 0);
    const b = path(i - 100, 50, 9, -12);
    for (const p of a) p.z = 55 * Math.sin((p.x + i) / 65);
    check(a, b);
    check(b, a);
  }
});
