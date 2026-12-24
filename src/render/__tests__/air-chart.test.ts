import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airport as valley } from '../../certification/fixtures/valley.ts';
import { createAirRunwayChart } from '../air-runway-chart.ts';
import { drawScopeGrid, METRES_PER_NM } from '../radar-style.ts';

test('the air chart extends reciprocal arrivals from their own runway ends', () => {
  const dashed: number[][] = [];
  let dash = false;
  let start: number[] = [];
  const g = {
    save() {},
    restore() {},
    setLineDash(pattern: number[]) {
      dash = Boolean(pattern.length);
    },
    beginPath() {},
    moveTo(x: number, y: number) {
      start = [x, y];
    },
    lineTo(x: number, y: number) {
      if (dash) dashed.push([...start, x, y]);
    },
    stroke() {},
  } as unknown as CanvasRenderingContext2D;
  createAirRunwayChart(valley())({
    g,
    sx: (x) => x,
    sz: (z) => z,
    w: 500,
    h: 400,
    edge: '#999',
    secondary: '#666',
  });

  const primary = dashed
    .filter(([, startZ]) => startZ === 0)
    .sort(([a], [b]) => a - b);
  assert.deepEqual(primary[1], [1550, 0, 1550 - 110 + 20 * METRES_PER_NM, 0]);
  assert.deepEqual(primary[0], [0, 0, 170 - 20 * METRES_PER_NM, 0]);
  assert.equal(
    dashed.length,
    4,
    'the departure-only perpendicular runway has no approach chart',
  );
});

test('cardinal bearing marks remain inside a compact scope when the airport is offscreen', () => {
  const labels = new Map<string, [number, number]>();
  const g = {
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    arc() {},
    fillRect() {},
    measureText: (s: string) => ({ width: 5.4 * s.length }),
    fillText: (s: string, x: number, y: number) => labels.set(s, [x, y]),
  } as unknown as CanvasRenderingContext2D;
  drawScopeGrid(
    g,
    180,
    90,
    { sx: (x) => 500 + x * 0.2, sz: (z) => -350 + z * 0.2 },
    true,
  );
  assert.deepEqual([...labels.keys()].slice(0, 4), [
    '000',
    '090',
    '180',
    '270',
  ]);
  for (const [x, y] of [...labels.values()].slice(0, 4)) {
    assert.ok(x >= 5 && x <= 159 && y >= 13 && y <= 86);
  }
});
