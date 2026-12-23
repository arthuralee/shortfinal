import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchoredZoom, towerLens } from '../tower-optics.ts';

for (const perspective of [true, false]) {
  test(
    'zoom preserves a tilted, off-axis tower sightline in ' +
      (perspective ? 'WebGL' : 'Canvas'),
    () => {
      for (const [w, h] of [
        [1440, 855],
        [390, 470],
      ]) {
        const x = 0.79 * w,
          y = 0.27 * h;
        const { cy, focal } = towerLens(w, h, perspective);
        function ray({
          tilt,
          pan,
          zoom,
        }: {
          tilt: number;
          pan: number;
          zoom: number;
        }) {
          const right = x - w / 2,
            up = cy - y,
            f = focal * zoom;
          const vertical = perspective
            ? up * Math.cos(tilt) + f * Math.sin(tilt)
            : up + f * Math.tan(tilt);
          const forward = perspective
            ? f * Math.cos(tilt) - up * Math.sin(tilt)
            : f;
          const heading = pan + Math.atan2(right, forward);
          return [
            Math.cos(heading),
            Math.sin(heading),
            Math.atan2(vertical, Math.hypot(right, forward)),
          ];
        }
        const initial = { pan: 3.1, tilt: -0.14, zoom: 0.84 };
        const next = anchoredZoom(initial, 2.4, w, h, x, y, perspective);
        const restored = anchoredZoom(
          next,
          initial.zoom,
          w,
          h,
          x,
          y,
          perspective,
        );
        for (const camera of [next, restored])
          ray(initial).forEach((n, i) =>
            assert.ok(Math.abs(ray(camera)[i] - n) < 1e-9),
          );
      }
    },
  );
}
