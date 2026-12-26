import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../tower.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import {
  evaluate,
  closePass,
  runwayConflict,
  resolvePasses,
  type Encounter,
} from '../evaluation.ts';
import { replayShift } from '../replay/recording.ts';

const lake = createTower(
  defineScenario({
    ...sampleDefinition,
    traffic: [sampleDefinition.traffic[1]],
  }),
);
test('Ground earns one completed departure on the final transfer, never on preview, pending readback, or simulated takeoff', () => {
  const host = createShiftHost(lake, 'ground', () => true);
  const ground = host.connect('ground', 'test');
  host.start();
  const transcript = 'United seventy seven monitor tower';
  host.preview(transcript);
  assert.equal(host.view.evaluation.departures, 0);
  assert.equal(ground.send({ transcript }).sequence, 1);
  assert.equal(host.view.evaluation.departures, 0);
  const reply = host.view.pendingReadbacks[0].reply;
  host.finishReadback(reply);
  host.advance(0.05);
  assert.equal(host.view.evaluation.departures, 1);
  assert.equal(host.view.moved, 1);
  host.advance(299.95);
  assert(host.view.finished);
  assert.equal(host.view.moved, 1);
  assert.equal(host.view.planes['UAL 77'].phase, 'departed');
  assert.deepEqual(evaluate(host.view), { points: 100, stars: 3, target: 1 });
  assert.deepEqual(
    replayShift(lake, host.view.recording).evaluation,
    host.view.evaluation,
  );
});
test('combined transfer is not a second departure and early closure cannot earn a rating', () => {
  const host = createShiftHost(lake, 'combined');
  const ground = host.connect('ground', 'test');
  host.start();
  assert.equal(
    ground.send({ transcript: 'United seventy seven monitor tower' }).sequence,
    1,
  );
  assert.equal(host.view.moved, 0);
  host.pause(true);
  host.endSession();
  assert.equal(evaluate(host.view).stars, undefined);
});
test('safe throughput earns a rating only on completed finite shifts, with safety taking priority', () => {
  const s = lake.fresh();
  s.finished = true;
  s.total = 4;
  for (const [moved, expected] of [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 3],
  ]) {
    s.moved = moved;
    s.score = 100 * moved;
    assert.equal(evaluate(s).stars, expected);
  }
  s.evaluation.nearMisses = 1;
  assert.equal(evaluate(s).stars, 2);
  s.separationFailure = { distance: 44, airplanes: ['a', 'b'] };
  assert.deepEqual(evaluate(s), { points: 0, stars: 0, target: 3 });
  s.continuous = { refresh: 0, offset: 0, cursor: 0, correction: 0 };
  assert.equal(evaluate(s).stars, undefined);
});

test('simulated positions still generate safety reports without lowering the player rating', () => {
  for (const mode of ['tower', 'ground', 'combined'] as const) {
    const s = lake.fresh(mode);
    const a = Object.values(s.planes)[0];
    a.controller = 'tower';
    a.phase = 'airborne';
    a.spd = 80;
    const b = { ...a, id: 'other', phase: 'holdingCross' as const };
    s.score = 300;
    s.moved = 3;
    s.total = 4;
    s.finished = true;
    function pass() {
      const active: Encounter[] = [];
      closePass(s, a, b, 60 ** 2, active);
      resolvePasses(s, active, () => assert.fail('early'));
      let reports = 0;
      resolvePasses(s, [], () => reports++);
      assert.equal(reports, 1);
    }
    runwayConflict(s, a, b);
    pass();
    assert.equal(s.conflicts, 1);
    assert.equal(s.evaluation.nearMisses, 1);
    assert.equal(s.score, mode === 'ground' ? 300 : 125);
    assert.equal(evaluate(s).stars, mode === 'ground' ? 3 : 2);
    b.controller = 'ground';
    const before = s.score;
    pass();
    assert.equal(s.score, before - 150);
  }
});
