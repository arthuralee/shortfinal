import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareMetrics } from '../benchmark.mjs';

test('benchmark thresholds allow small timing variation and report increases', () => {
  const baseline = {
    'simulation.tick10.p95Ms': 0.1,
    'browser.cold.downloadBytes': 1000,
    'browser.started.meshes': 0,
    'paidRadio.total': 30,
  };
  const measured = {
    'simulation.tick10.p95Ms': 0.19,
    'browser.cold.downloadBytes': 1500,
    'browser.started.meshes': 1,
    'paidRadio.total': 30,
  };
  assert.deepEqual(
    compareMetrics(measured, baseline).map(({ metric }) => metric),
    ['browser.cold.downloadBytes', 'browser.started.meshes'],
  );
  assert.deepEqual(
    compareMetrics(measured, baseline, 60).map(({ metric }) => metric),
    ['browser.started.meshes'],
  );
});

test('benchmark reports metrics without a baseline and supports a Node-only subset', () => {
  const baseline = { 'browser.frames.p95Ms': 17, 'simulation.parse.p95Ms': 5 };
  assert.deepEqual(
    compareMetrics({ 'simulation.parse.p95Ms': 5 }, baseline),
    [],
  );
  assert.deepEqual(
    compareMetrics({ 'simulation.preview.p95Ms': 5 }, baseline),
    [
      {
        metric: 'simulation.preview.p95Ms',
        actual: 5,
        reason: 'missing baseline',
      },
    ],
  );
});
