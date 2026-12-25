import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../tower.ts';
import { replayShift } from '../replay/recording.ts';
import { flightBoard } from '../../ui/flight-board.ts';

const arrival = sampleDefinition.traffic[0];
const id = arrival.id;
function exercise(
  duration = 1600,
  others: typeof sampleDefinition.traffic = [],
) {
  const tower = createTower(
    defineScenario({
      ...sampleDefinition,
      duration,
      traffic: [arrival, ...others],
    }),
  );
  const s = tower.fresh('tower', 42);
  tower.activate(s);
  function until(condition: () => boolean) {
    while (!s.finished && !condition()) tower.step(s, 0.25);
    assert.ok(condition());
  }
  function say(command: string) {
    const result = tower.transmit(s, 'United twelve forty three ' + command);
    assert.ok(result.text, result.error);
  }
  return { s, tower, until, say };
}

test('a missed approach comes back on the same strip and needs a fresh landing clearance', () => {
  const { s, tower, until, say } = exercise();
  const original = s.planes[id];
  say('runway zero nine cleared to land');
  say('go around');
  assert.equal(s.queue.length, 0);
  say('contact departure');
  assert.equal(original.phase, 'departed');
  assert.equal(flightBoard(s).arrival.length, 0);
  assert.equal(s.queue.length, 1);
  assert.equal(tower.mission.seeds.length, 1);
  assert.equal(s.score, 0);
  assert.equal(s.moved, 0);
  until(() => s.planes[id] !== original);
  const p = s.planes[id];
  assert.equal(p.phase, 'final');
  assert.equal(p.clear, null);
  assert.equal(p.controller, 'tower');
  assert.equal(s.total, 1);
  assert.deepEqual(flightBoard(s).arrival, [p]);
  assert.equal(s.events.filter((e) => e.radio === 'visual').length, 2);
  say('runway zero nine cleared to land');
  until(() => p.phase === 'vacated');
  assert.equal(s.conflicts, 0);
  assert.deepEqual(replayShift(tower, s.recording).planes, s.planes);
});

test('automatic missed approach transfer returns once and never keeps a short shift alive', () => {
  for (const duration of [300, 1800]) {
    const { s, tower, until } = exercise(duration);
    until(() => s.planes[id].missedApproach === true);
    assert.equal(s.queue.length, Number(duration > 300));
    until(() => s.finished);
    assert.equal(
      s.events.filter((e) => e.radio === 'goAround').length,
      duration > 300 ? 2 : 1,
    );
    assert.equal(s.recording.commands.length, 0);
    assert.deepEqual(replayShift(tower, s.recording), s);
  }
});

test('resequence around future finals without changing their times or the original schedule', () => {
  const other = [540, 390, 465].map((due, i) => ({
    ...arrival,
    id: 'SWA ' + (210 + i),
    due,
  }));
  const { s, tower, say } = exercise(1600, other);
  const before = structuredClone(tower.mission.seeds);
  say('go around');
  say('contact departure');
  assert.ok(s.queue.find(([flight]) => flight === id)![2] >= 630);
  assert.deepEqual(
    s.queue.filter(([flight]) => flight !== id),
    before.slice(1),
  );
  assert.deepEqual(tower.mission.seeds, before);
  assert.deepEqual(tower.fresh().queue, before.slice(1));
});

test('a handoff preview cannot book a slot and a stale readback cannot clear the new approach', () => {
  const { s, tower, say, until } = exercise();
  say('go around');
  assert.ok(
    tower.previewReadback(s, 'United twelve forty three contact departure'),
  );
  assert.ok(
    tower.execute(s, id, { action: 'handoff', runway: '09' }, null).text,
  );
  assert.equal(s.queue.length, 0);
  until(() => !!s.planes[id].returning);
  assert.equal(s.pendingReadbacks, undefined);
  assert.equal(s.planes[id].controller, 'tower');
  assert.deepEqual(replayShift(tower, s.recording).planes, s.planes);
});
