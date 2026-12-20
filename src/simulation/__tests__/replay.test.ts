import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../../session/registry.ts';
import { createTower } from '../tower.ts';
import { replayShift } from '../replay/recording.ts';
import type { SurfaceAction } from '../types.ts';

test('headless replay reconstructs a live Practice shift from accepted inputs only', () => {
  const tower = session('sfoPacific');
  const s = tower.fresh();
  tower.activate(s);
  const id = 'SINGAPORE 32';
  assert(tower.command(s, id, 'takeoff').error);
  assert(
    tower.transmit(s, 'Singapore 32 runway 28 right cleared to land').text,
  );
  assert(tower.command(s, id, 'land').error);
  assert.equal(s.recording.commands.length, 1);
  const initial = structuredClone(s);
  while (!s.finished && s.planes[id].phase !== 'rolling') tower.step(s, 0.05);
  const plan: SurfaceAction[] = [
    { action: 'exit', exit: 'T' },
    { action: 'cross', runway: '28L' },
    { action: 'handoffGround' },
  ];
  assert(tower.clearance(s, id, plan).text);
  plan[1].runway = '09';
  while (!s.finished && s.planes[id].phase !== 'parked') tower.step(s, 0.05);
  assert.equal(s.planes[id].phase, 'parked');
  assert.equal(
    s.recording.commands.length,
    2,
    'deferred actions are not new inputs',
  );
  assert.equal(s.recording.cadence.length, 1);
  const log = JSON.parse(JSON.stringify(s.recording));
  const replay = replayShift(tower, log);
  assert.deepEqual(replay.planes, s.planes);
  assert.deepEqual(replay.events, s.events);
  assert.deepEqual(replay.queue, s.queue);
  assert.equal(replay.moved, s.moved);
  assert.equal(replay.score, s.score);
  assert.equal(replay.t, s.t);
  assert.deepEqual(replayShift(tower, s.recording, 0), initial);
  assert.throws(
    () => replayShift(session('sfoSchedule'), log),
    /mission mismatch/,
  );
  assert.throws(
    () => replayShift(tower, log, log.ticks + 1),
    /Invalid replay tick/,
  );
});

test('replay preserves same-tick command order and debug clock changes', () => {
  const tower = session('sfoSchedule@610+1');
  const s = tower.fresh();
  const flights = s.schedule.filter((f) =>
    ['ACA562', 'AAL2758'].includes(f.flight),
  );
  while (!s.finished && flights.some((f) => !s.planes[f.id]))
    tower.step(s, 0.25);
  for (const f of flights.reverse())
    assert(tower.command(s, f.id, 'land').text);
  tower.step(s, 0.031);
  for (let i = 0; i < 300; i++) tower.step(s, 0.05);
  assert.equal(s.recording.cadence.length, 3);
  assert.deepEqual(
    s.recording.commands.map((c) => c.id),
    flights.map((f) => f.id),
  );
  assert.deepEqual(replayShift(tower, s.recording), s);
  const edited = structuredClone(s.recording);
  edited.commands[0].id = 'unassigned';
  assert.throws(() => replayShift(tower, edited), /diverged/);
});

test('a substitute mesh, different paint and dormant wake metadata cannot change a replay', () => {
  const tower = session('sfoPacific');
  const s = tower.fresh();
  const id = 'SINGAPORE 32';
  const p = s.planes[id];
  const perf = p.motion.perf;
  assert.equal(perf.wake, 'H');
  p.motion.perf = { ...perf, wake: 'L' };
  assert(tower.command(s, id, 'land').text);
  while (!s.finished && p.phase !== 'vacated') tower.step(s, 0.05);
  assert.equal(p.phase, 'vacated');
  const alternate = structuredClone(tower.mission);
  Object.assign(alternate.fleet[id], {
    airframe: 'narrow',
    appearance: { equipment: 'b738-scimitar', livery: 'asa-b738' },
    legacyModel: undefined,
  });
  const replay = replayShift(createTower(alternate), s.recording);
  const other = replay.planes[id];
  assert.notEqual(other.airframe, p.airframe);
  assert.deepEqual(other.motion.perf, perf);
  assert.deepEqual(other.motion, { ...p.motion, perf });
  assert.deepEqual(replay.events, s.events);
  assert.equal(replay.score, s.score);
  assert.equal(replay.conflicts, s.conflicts);
});
