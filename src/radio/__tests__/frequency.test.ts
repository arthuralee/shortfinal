import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrequency, superseded } from '../scheduling/frequency.ts';
import { radioPriority } from '../scheduling/priority.ts';
import type { RadioCue } from '../types.ts';

const call = (id: string, radio: string, tower = false) => {
  const cue: RadioCue = {
    scenario: 'exercise',
    id,
    ...(tower ? { station: 'tower', action: radio } : { radio }),
  };
  return { cue, priority: radioPriority(cue) };
};
test('the addressed pilot gets the next slot while routine calls wait for a gap on only their own frequency', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const a = createFrequency(),
    b = createFrequency();
  const tx = call('one', 'land', true),
    ack = call('one', 'land'),
    other = call('two', 'takeoff', true),
    urgent = call('three', 'goAround'),
    check = call('four', 'visual');
  assert.deepEqual(a.order([tx, other, check, ack]), [tx, ack, other, check]);
  a.start(tx.cue);
  a.release();
  assert.deepEqual(a.order([other, check, ack, urgent]), [
    urgent,
    ack,
    other,
    check,
  ]);
  assert.deepEqual(b.order([other, check, ack]), [other, ack, check]);
  const gap = a.wait(check, 1);
  assert.ok(gap >= 260 && gap <= 530);
  assert.equal(b.wait(check, 1), 0);
  assert.equal(a.wait(ack, 1), 0);
  assert.equal(a.wait(urgent, 1), 0);
  assert.ok(a.wait(check, 4) < gap);
  t.mock.timers.tick(gap);
  assert.equal(a.wait(check, 1), 0);
  a.start(ack.cue);
  assert.deepEqual(a.order([other, ack]), [other, ack]);
});
test('a late answer cancels only the addressed pending request', () => {
  for (const [ask, answer] of [
    ['confirmLand', 'land'],
    ['confirmLineup', 'lineup'],
    ['confirmLineup', 'takeoff'],
    ['alreadyLined', 'takeoff'],
    ['readyAgain', 'hold'],
    ['departureCheckIn', 'crossHold'],
    ['stillLined', 'takeoff'],
    ['requestDeparture', 'departure'],
    ['requestGround', 'handoffGround'],
    ['requestCrossing', 'crossGround'],
    ['requestCrossing', 'hold'],
    ['requestCrossing', 'crossingReminder'],
    ['departureCrossingCheckIn', 'crossSequence'],
    ['crossingReminder', 'crossGround'],
  ]) {
    const pending = call('one', ask).cue,
      response = call('one', answer).cue;
    assert.equal(superseded(pending, response), 'answered');
    assert.equal(
      superseded(pending, { ...response, scenario: 'different' }),
      undefined,
    );
    assert.equal(superseded(pending, { ...response, id: 'two' }), undefined);
  }
});
