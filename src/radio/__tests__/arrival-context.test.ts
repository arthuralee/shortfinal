import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lakeExpansion } from '../../certification/fixtures/lake.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { controllerIntentTransmission } from '../controller-transmission.ts';
import { readbackCue } from '../scheduling/readback-api.ts';
import { readbackKey } from '../scheduling/readbacks.ts';

test('only some fair-weather arrivals report a named visual, including after replay', () => {
  const tower = session('sfoPacific');
  for (const weather of ['fair', 'fog', 'rain'] as const) {
    const host = createShiftHost(tower, 'tower', undefined, 42, { weather });
    host.start();
    host.advance(69);
    const checks = host.view.events.filter((e) => e.radio === 'visual');
    assert.equal(checks.length, 2);
    assert.deepEqual(
      replayShift(tower, host.view.recording).events.filter(
        (e) => e.radio === 'visual',
      ),
      checks,
    );
    const [first, second] = checks;
    assert.equal(first.rwy, '28R');
    assert.doesNotMatch(first.text, /Quiet Bridge/);
    const cue = readbackCue(host.view.mode, second);
    const line = authorizeCue(cue);
    assert.ok(line);
    const valid = compileReadbackValidation(line.text, line.readbackContext);
    const spoken = line.text
      .replace('United eight seventy six', 'United 876')
      .replace('two eight right', '28R');
    assert(valid(spoken));
    assert(!valid(spoken.replace('28R', '28L')));
    assert(!valid(spoken.replace('876', '867')));
    if (weather === 'fair') {
      assert.match(
        second.text,
        /on the Quiet Bridge Visual, runway two eight right/,
      );
      assert(!valid(spoken.replace('Quiet Bridge ', '')));
    } else
      for (const call of checks) {
        assert.match(call.text, /final runway two eight right/);
        assert.doesNotMatch(call.text, /visual/i);
      }
    assert.equal(authorizeCue({ ...cue, radio: 'land' }), null);
    assert.equal(authorizeCue({ ...cue, visualApproach: 'Other' }), null);
  }
});

test('a named visual is scoped to the assigned runway, airport, arrival and recorded window', () => {
  const scenario = 'sfoSchedule@810+30';
  const tower = session(scenario);
  const host = createShiftHost(tower);
  host.start();
  host.advance(1);
  const check = host.view.events.find((e) => e.radio === 'visual');
  assert.equal(check.phrasing, 'namedVisual');
  const cue = readbackCue(scenario, check);
  assert.ok(authorizeCue(cue));
  assert.equal(authorizeCue({ ...cue, scenario: 'sfoSchedule@570+1' }), null);
  const other = session('sfoSchedule@570+30').mission;
  const [id] = other.seeds.find(
    ([id, runway]) => runway === '28L' && other.fleet[id].arrival,
  );
  assert.equal(
    authorizeCue({ ...cue, scenario: other.id, id, rwy: '28L' }),
    null,
  );
  const [arrival, rwy] = lakeExpansion.seeds.find(
    ([id]) => lakeExpansion.fleet[id].arrival,
  );
  assert.equal(
    authorizeCue(
      { ...cue, id: arrival, scenario: lakeExpansion.id, rwy },
      new Map([[lakeExpansion.id, lakeExpansion]]),
    ),
    null,
  );
  assert.equal(
    authorizeCue({
      ...cue,
      scenario: 'sfoPacific',
      id: 'UNITED 234',
      rwy: '28L',
    }),
    null,
  );
});

test('landing traffic advisory requires an actual lineup on an intersecting runway', () => {
  const tower = session('sfoSchedule@833+30');
  const host = createShiftHost(tower, 'tower', undefined, 42);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(316);
  const p = Object.values(host.view.planes).find((p) => p.phase === 'final');
  const other = Object.values(host.view.planes).find(
    (p) => p.phase === 'holding' && p.rwy === '01L',
  );
  assert.ok(p && other);
  const land = (s = host.view) =>
    controllerIntentTransmission(p, { action: 'land' }, tower.mission, s);
  const ordinary = land();
  assert.doesNotMatch(ordinary.text, /traffic/);
  const groupReport = ordinary.text + ' Traffic is holding on runway one.';
  assert.equal(host.preview(groupReport), undefined);
  assert.equal(
    seat.send({ id: other.id, intent: { action: 'lineup' } }).sequence,
    1,
  );
  assert.deepEqual(land(), ordinary);
  host.advance(17);
  assert.equal(other.phase, 'lined');
  const tx = land();
  assert.match(
    tx.text,
    /traffic holding on the intersecting runway, runway two eight right, cleared to land/,
  );
  assert.notEqual(readbackKey(ordinary.cue), readbackKey(tx.cue));
  assert.equal(authorizeCue(tx.cue)?.text, tx.text);
  const verify = compileReadbackValidation(
    tx.text,
    authorizeCue(tx.cue).readbackContext,
  );
  assert(verify(tx.text));
  assert(!verify(ordinary.text));
  for (const change of [
    { trafficId: p.id },
    { trafficId: 'unknown' },
    { action: 'continue' },
    { rwy: '28L' },
    { scenario: 'sfoSchedule@570+1' },
  ])
    assert.equal(authorizeCue({ ...tx.cue, ...change }), null);
  const pending = host.snapshot().state;
  assert(tower.issue(pending, other.id, { action: 'takeoff' }, true).text);
  assert.deepEqual(land(pending), ordinary);
  const baseline = host.preview(ordinary.text);
  assert.equal(baseline.radio, 'land');
  const report = 'traffic holding on the intersecting runway';
  for (const transcript of [
    tx.text,
    tx.text.replace(report, 'traffic holding on runway one left'),
    ordinary.text + ' Traffic holding on runways one.',
    tx.text.replace(report, 'traffic is holding runway 1'),
    groupReport,
  ])
    assert.deepEqual(host.preview(transcript), baseline, transcript);
  for (const transcript of [
    tx.text.replace(report, 'traffic holding on runway one right'),
    tx.text.replace(report, 'traffic holding on runway two eight right'),
    tx.text.replace('runway two eight right, ', ''),
    tx.text.replace(
      'cleared to land',
      'cleared to land, hold short of runway one left',
    ),
    ordinary.text + ' After traffic holding on the intersecting runway.',
    ordinary.text + ' Traffic holding on the intersecting runway, runway 28L.',
  ])
    assert.equal(host.preview(transcript), undefined, transcript);
  assert.equal(seat.send({ transcript: tx.text }).text, baseline.text);
  assert.equal(host.playerCommands, 2);
  assert.equal(other.phase, 'lined');
  assert.equal(
    seat.send({ id: other.id, intent: { action: 'takeoff' } }).sequence,
    3,
  );
  assert.deepEqual(land(), ordinary);
  assert(tower.parse(tx.text, host.view.planes).error);
  assert.equal(host.preview(groupReport), undefined);
});
