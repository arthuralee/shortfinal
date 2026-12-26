import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session } from '../../session/registry.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { validateAssignments } from '../../scenarios/assignments.ts';
import radio from '#content/radio';

test('Ramp release holds departures while preserving arrival timing, taxi admission and replay', () => {
  const base = session('sfoSchedule@810+30');
  const live = session('sfoSchedule@shift-ramp-release');
  const s = live.fresh('ground');
  live.activate(s);
  const held = base.mission.seeds.filter(
    ([id, , due]) => !base.mission.fleet[id].arrival && due < 360,
  );
  assert(held.length >= 3);
  assert.deepEqual(
    live.mission.seeds.filter(([id]) => live.mission.fleet[id].arrival),
    base.mission.seeds.filter(([id]) => base.mission.fleet[id].arrival),
  );
  for (let i = 0; i < 3599; i++) live.step(s, 0.1);
  for (const [id] of held) assert(!s.planes[id]);
  for (let i = 0; i < 30; i++) live.step(s, 0.1);
  assert(Object.values(s.planes).some((p) => !p.arrival && p.phase === 'gate'));
  assert(!s.finished);
  assert.deepEqual(replayShift(live, s.recording).planes, s.planes);
  assert.deepEqual(
    base.mission.seeds,
    session('sfoSchedule@810+30').mission.seeds,
  );
  const outside = session('sfoSchedule@shift-first-light').mission.seeds[0][0];
  assert(!radio.get(live.mission.id).assignments.has(outside));
  assert(!radio.get('sfoSchedule@shift-bogus'));
  assert.throws(() => session('sfoSchedule@shift-bogus'));
});
test('recorded assignments reject ambiguous names, empty windows and impossible release times', () => {
  const schedule = session('sfoSchedule').mission.recordedSchedule;
  const first = schedule.assignments[0];
  for (const assignments of [
    [first, first],
    [{ ...first, id: '@illegal' }],
    [{ ...first, releaseAfter: 1800 }],
    [{ ...first, start: 1440 }],
  ]) {
    assert.throws(
      () => validateAssignments({ ...schedule, assignments }),
      /Invalid recorded/,
    );
  }
});
