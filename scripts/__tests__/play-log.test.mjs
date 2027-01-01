import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseLog,
  analyze,
  seconds,
  timeline,
  inspectReplay,
} from '../play-log.mjs';
import { shiftLog } from '../../src/ui/shift-log.ts';
import { session } from '../../src/session/registry.ts';
import { createShiftHost } from '../../src/session/shift-host.ts';

test('local analysis retains evidence for rejected calls that are absent from replay', () => {
  const host = createShiftHost(session('sfoPacific'), 'tower', () => true, 7);
  const tower = host.connect('tower', 'local');
  host.start();
  assert(tower.send({ transcript: 'Singapore 33 cleared to land' }).error);
  const call = tower.send({
    transcript: 'Singapore 32 runway 28R cleared to land',
  });
  assert.equal(call.sequence, 1);
  const reply = host.view.events.at(-1);
  host.advance(16);
  host.finishReadback(reply);
  host.advance(1);
  const { text } = shiftLog(host, host.view.events, {
    turns: [{ at: 0, outcome: 'direct_rejected', deliveries: [] }],
    deliveryIssues: [{ at: 1, retries: 1, heard: true, state: 'completed' }],
  });
  const log = parseLog(text.replaceAll('\n', '\r\n'));
  assert.match(log.header[0], /^Short Final · /);
  assert.equal(log.recording.commands.length, 1);
  assert(analyze(log).some((f) => f.issue === 'direct_rejected'));
  assert(analyze(log).some((f) => f.issue === 'Retried call'));
  const before = inspectReplay(log, 15.5);
  assert(before.issues.some((i) => i.issue.includes('Readback pending')));
  assert.equal(
    before.aircraft.find((p) => p.id === 'SINGAPORE 32').clear,
    null,
  );
  const after = inspectReplay(log);
  assert.equal(after.issues.length, 0);
  assert.equal(
    after.aircraft.find((p) => p.id === 'SINGAPORE 32').clear,
    'land',
  );
  assert.equal(after.tick, host.tick);
  assert.equal(after.warnings.filter((w) => w.includes('data')).length, 0);
  log.recording.commands[0].intent = { action: 'takeoff' };
  assert.throws(() => inspectReplay(log), /diverged/);
});
test('arbitrary cadence and elapsed minutes beyond midnight', () => {
  const t = timeline({
    ticks: 12,
    mode: 'example',
    commands: [],
    cadence: [
      { tick: 0, dt: 0.05 },
      { tick: 10, dt: 0.1 },
    ],
  });
  assert.equal(t.tickAt(0.49), 9);
  assert.equal(t.tickAt(0.6), 11);
  assert.equal(t.timeAt(12), 0.7);
  assert.throws(() => t.tickAt(1));
  assert.equal(seconds('1500:01'), 90001);
  assert.throws(() => seconds('2:63'));
  assert.throws(() => parseLog('Simulation replay (JSON)\ninvalid'));
});
test('transcript clues work without a recording and do not echo player text', () => {
  const log = parseLog(
    '00:01 [ground] You · Test 42 hold\n00:02 Sim · Say again\n00:03 [tower] You · Test 42 hold\n00:04 [ground] You (flight-id) · Test 42 hold',
  );
  assert.deepEqual(
    analyze(log).map((f) => f.at),
    [2, 4],
  );
  assert.deepEqual(log.header, []);
  assert(!JSON.stringify(analyze(log)).includes('Test 42'));
  assert.throws(() => inspectReplay(log), /No simulation/);
});

test('a superseded clearance is no longer waiting for a readback', () => {
  const host = createShiftHost(session('sfoPacific'), 'tower', () => true, 7);
  const tower = host.connect('tower', 'local');
  host.start();
  assert.equal(
    tower.send({ transcript: 'Singapore 32 runway 28R cleared to land' })
      .sequence,
    1,
  );
  host.advance(2);
  assert.equal(
    tower.send({ transcript: 'Singapore 32 go around' }).sequence,
    2,
  );
  host.finishReadback(host.view.events.at(-1));
  host.advance(16);
  const log = parseLog(shiftLog(host, host.view.events, {}).text);
  assert.equal(inspectReplay(log).issues.length, 0);
});
