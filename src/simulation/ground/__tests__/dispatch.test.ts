import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airport, scenario } from '../../../certification/fixtures/valley.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';

const field = airport();
field.ground = {
  turns: { push: ['taxi'] },
  stands: { A1: { pushback: 'push', departures: { '27': [['taxi']] } } },
  segments: {
    push: [
      [1300, 130],
      [1350, 100],
    ],
    taxi: [
      [1350, 100],
      [1460, 100],
    ],
  },
};
const id = 'VAL 42';
const tower = createTower(
  scenario(field, [
    {
      id,
      rwy: '27',
      due: 0,
      type: 'AT72',
      color: '#fff',
      departureStand: 'A1',
    },
  ]),
);

test('Ground pushback hold waits past the gate timer and replays exactly', () => {
  const s = tower.fresh();
  tower.activate(s);
  const p = s.planes[id];
  const scheduled = p.pushbackAt;
  assert.equal(p.phase, 'gate');
  assert.equal(p.controller, 'ground');
  assert.deepEqual(tower.actionOptions(p), []);
  assert(tower.execute(s, id, { action: 'holdPushback', runway: p.rwy }).error);
  assert(tower.execute(s, id, { action: 'releasePushback' }).error);
  assert(tower.execute(s, id, { action: 'holdPushback' }).text);
  assert(tower.execute(s, id, { action: 'holdPushback' }).error);

  tower.step(s, scheduled + 1);
  assert.equal(p.phase, 'gate');
  assert.equal(p.pushbackAt, scheduled);
  assert.equal(p.pushbackHeld, true);
  assert(tower.execute(s, id, { action: 'releasePushback' }).text);
  assert.equal(p.pushbackAt, scheduled);
  assert.equal(p.pushbackHeld, undefined);
  tower.step(s, 0.05);
  assert.equal(p.phase, 'pushing');
  assert(tower.execute(s, id, { action: 'holdPushback' }).error);
  assert.deepEqual(s.recording.commands, [
    { tick: 0, id, intent: { action: 'holdPushback' } },
    { tick: 1, id, intent: { action: 'releasePushback' } },
  ]);
  assert.deepEqual(replayShift(tower, s.recording), s);
});

test('releasing an early hold preserves the earliest pushback time', () => {
  const s = tower.fresh();
  const p = s.planes[id];
  const scheduled = p.pushbackAt;
  assert(tower.execute(s, id, { action: 'holdPushback' }).text);
  tower.step(s, 0.5);
  assert(tower.execute(s, id, { action: 'releasePushback' }).text);
  tower.step(s, scheduled - s.t - 0.25);
  assert.equal(p.phase, 'gate');
  tower.step(s, 0.25);
  assert.equal(p.phase, 'pushing');
});
