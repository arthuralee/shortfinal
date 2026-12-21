import assert from 'node:assert/strict';
import { test } from 'node:test';
import { radarBackground } from '../radar-background.ts';

test('the radar map is reused and invalidates on pan, zoom, backing resolution or airport change', () => {
  let maps = 0,
    draws = 0;
  const noop = () => {};
  const context = new Proxy(
    { measureText: () => ({ width: 10 }) },
    { get: (object, key) => object[key] ?? noop },
  );
  const canvas = {
    width: 300,
    height: 160,
    ownerDocument: { createElement: () => ({ getContext: () => context }) },
  };
  const g = {
    save: noop,
    restore: noop,
    resetTransform: noop,
    getTransform: noop,
    drawImage: () => draws++,
  };
  const airport = { radar: () => maps++ };
  function show(x, scale, scene = airport) {
    return radarBackground(
      canvas,
      g,
      300,
      160,
      { sx: (n) => n * scale + x, sz: (n) => n * scale },
      scene,
    );
  }
  const first = show(0, 1);
  assert.equal(show(0, 1), first);
  assert.equal(maps, 1);
  show(10, 1);
  show(10, 2);
  canvas.width = 600;
  show(10, 2);
  show(10, 2, { ...airport });
  assert.equal(maps, 5);
  assert.equal(draws, 6);
});
