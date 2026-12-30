import assert from 'node:assert/strict';
import { test } from 'node:test';
import practice from '../../airports/sfo/scenarios/practice.scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import { groundTag, drawHistory } from '../radar-symbols.ts';
import { radarProjection } from '../view-math.ts';
import { createTrackHistory } from '../track-history.ts';

test('air history uses separate flight IDs, simulation time, and the current projection', () => {
  const history = createTrackHistory();
  const state = createTower(practice).fresh();
  const base = state.planes['SINGAPORE 32'];
  const a = { ...base, id: 'one', x: 100, z: 0 };
  const b = { ...base, id: 'two', x: 400, z: 300 };
  state.planes = { one: a, two: b, ground: state.planes['UNITED 234'] };
  const first = history(state);
  assert.equal(first[0].positions.size, 2);
  a.x += 200;
  assert.equal(history(state).length, 1);
  assert.deepEqual(first[0].positions.get(a.id), [100, 0]);
  state.t += 4;
  const scans = history(state);
  assert.deepEqual(scans[0].positions.get(a.id), [300, 0]);
  assert.deepEqual(scans[0].positions.get(b.id), [400, 300]);
  const dots: number[][] = [];
  const ctx = {
    fillRect(x: number, y: number) {
      dots.push([x + 1.5, y + 1.5]);
    },
  } as unknown as CanvasRenderingContext2D;
  for (const view of [{}, { zoom: 3, dx: 0.1, dy: -0.05 }]) {
    const projection = radarProjection(600, 450, practice.bounds, view);
    drawHistory(ctx, projection, scans, [a, b]);
    assert.deepEqual(dots.pop(), projection.project(100, 0));
    assert.equal(dots.length, 0, 'no invented dots for a stationary target');
  }
  for (let i = 0; i < 80; i++) {
    state.t++;
    history(state);
  }
  assert.equal(history(state).length, 5);
  state.t += 60;
  assert.equal(history(state).length, 1);
  state.t += 4;
  assert.equal(history(state).length, 2);
  assert.equal(history({ ...state }).length, 1);
});
test('surface tags use the actual aircraft type with outbound destination or arrival gate', () => {
  const state = createTower(practice).fresh();
  const base = state.planes['SINGAPORE 32'];
  assert.equal(
    groundTag({ ...base, type: 'B77W', arrival: false, to: 'HKG' }),
    'B77W HKG',
  );
  assert.equal(
    groundTag({
      ...base,
      type: 'B39M',
      arrivalGate: { gate: 'B13', match: 'flight-number' },
    }),
    'B39M B13',
  );
  assert.equal(
    groundTag({ ...base, type: 'B39M', arrivalGate: undefined }),
    'B39M',
  );
});
