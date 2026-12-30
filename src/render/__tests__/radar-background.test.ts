import assert from 'node:assert/strict';
import { test } from 'node:test';
import { radarBackground } from '../radar-background.ts';
import { radarProjection } from '../view-math.ts';

test('the radar map is reused and invalidates on pan, zoom, backing resolution or airport change', () => {
  let maps = 0,
    draws = 0,
    rings = 0;
  const labels: string[] = [];
  const noop = () => {};
  const context = new Proxy(
    {
      measureText: () => ({ width: 10 }),
      arc: () => rings++,
      fillText: (text: string) => labels.push(text),
    },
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
  function show(
    dx,
    zoom,
    scene = airport,
    mode: 'air' | 'surface' = 'air',
    rotation = 0,
  ) {
    const projection = radarProjection(
      300,
      160,
      {
        xMin: -5000,
        xMax: 5000,
        zMin: -3000,
        zMax: 3000,
        rotation,
      },
      { dx, zoom },
    );
    return radarBackground(
      canvas as unknown as HTMLCanvasElement,
      g as unknown as CanvasRenderingContext2D,
      300,
      160,
      projection,
      scene,
      mode,
    );
  }
  const first = show(0, 1);
  assert.equal(show(0, 1), first);
  assert.equal(maps, 1);
  show(0.1, 1);
  show(0.1, 2);
  canvas.width = 600;
  show(0.1, 2);
  show(0.1, 2, { ...airport });
  assert.equal(maps, 5);
  assert.equal(draws, 6);
  assert.ok(rings > 0);
  labels.length = 0;
  rings = 0;
  const surface = show(0.1, 2, airport, 'surface', 0);
  assert.equal(show(0.1, 2, airport, 'surface', 0), surface);
  assert.notEqual(show(0.1, 2, airport, 'surface', -0.5), surface);
  assert.equal(rings, 0);
  assert.deepEqual(labels, ['1000 m', 'N', '1000 m', 'N']);
  assert.equal(maps, 7);
});
