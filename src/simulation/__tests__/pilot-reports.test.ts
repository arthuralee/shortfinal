import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario, register } from '../../scenarios/scenario.ts';
import { createTower } from '../tower.ts';
import { replayShift } from '../replay/recording.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { reports } from '../../radio/phraseology/reports.ts';

const [arrival, departure] = sampleDefinition.traffic;
function exercise(traffic = sampleDefinition.traffic) {
  const mission = defineScenario({ ...sampleDefinition, traffic });
  const tower = createTower(mission);
  const shift = tower.fresh();
  tower.activate(shift);
  function run(seconds: number) {
    const target = shift.t + seconds;
    while (!shift.finished && shift.t < target) tower.step(shift, 0.25);
  }
  const count = (radio: string) =>
    shift.events.filter((event) => event.radio === radio).length;
  function command(id: string, action: string) {
    const result = tower.command(shift, id, action);
    assert.equal(result.error, undefined);
  }
  return { tower, shift, count, command, run };
}

test('ready calls repeat just once unless the controller already instructed the pilot to hold', () => {
  for (const answer of [true, false]) {
    const { shift, tower, count, run, command } = exercise([departure]);
    run(50);
    assert.equal(count('readyAgain'), 0);
    if (answer) command(departure.id, 'hold');
    run(220);
    assert.equal(count('readyAgain'), answer ? 0 : 1);
    assert.deepEqual(replayShift(tower, shift.recording).events, shift.events);
  }
});
test('a prolonged lineup stays silent and keeps its clock until takeoff, then prompts a missed transfer', () => {
  const { shift, tower, count, command, run } = exercise([departure]);
  command(departure.id, 'lineup');
  run(140);
  assert.equal(shift.planes[departure.id].phase, 'lined');
  assert.equal(shift.planes[departure.id].lineupAt, 0);
  assert.equal(
    shift.events.filter((e) => e.kind === 'request' && e.t > 0).length,
    0,
  );
  assert.equal(count('readyAgain'), 0);
  command(departure.id, 'takeoff');
  run(140);
  assert.equal(shift.planes[departure.id].lineupAt, undefined);
  assert.equal(count('requestDeparture'), 1);
  assert.equal(shift.recording.commands.length, 2);
  assert.deepEqual(replayShift(tower, shift.recording).events, shift.events);
});
test('an arrival calls once after vacating unless transferred to Ground', () => {
  for (const transfer of [false, true]) {
    const { shift, count, command, run } = exercise([arrival]);
    command(arrival.id, 'land');
    while (shift.t < 160 && shift.planes[arrival.id].phase !== 'vacated')
      run(1);
    assert.equal(shift.planes[arrival.id].phase, 'vacated');
    if (transfer) command(arrival.id, 'handoffGround');
    run(130);
    assert.equal(count('requestGround'), transfer ? 0 : 1);
  }
});
test('short final reports physical traffic once with either iteration order and leaves the clearance intact', () => {
  for (const occupied of [true, false]) {
    for (const reverse of [true, false]) {
      const { shift, count, command, run } = exercise();
      if (reverse)
        shift.planes = Object.fromEntries(
          Object.entries(shift.planes).reverse(),
        );
      command(arrival.id, 'land');
      if (occupied) command(departure.id, 'lineup');
      run(65);
      assert.equal(count('runwayTraffic'), Number(occupied));
      assert.equal(shift.planes[arrival.id].clear, 'land');
      assert.equal(count('confirmLand'), 0);
    }
  }
});
test('an exit that becomes unreachable prompts a single pilot report', () => {
  const { shift, count, command, run } = exercise([arrival]);
  command(arrival.id, 'land');
  while (shift.t < 100 && shift.planes[arrival.id].phase !== 'rolling')
    run(0.25);
  shift.planes[arrival.id].requestedExit = 'unavailable';
  run(2);
  assert.equal(count('missedExit'), 1);
});
test('follow-ups require a matching flight, cause, direction and complete verified words', () => {
  const lake = defineScenario(sampleDefinition);
  const registry = register([lake, practice]);
  for (const [radio, entry] of Object.entries(reports)) {
    const crossing = ['requestCrossing', 'crossingReminder'].includes(radio);
    const departureCrossing = radio === 'departureCrossingCheckIn';
    const mission = crossing || departureCrossing ? practice : lake;
    const arriving = ['runwayTraffic', 'requestGround', 'missedExit'].includes(
      radio,
    );
    const id = crossing
      ? 'SINGAPORE 32'
      : departureCrossing
        ? 'UNITED 234'
        : arriving
          ? arrival.id
          : departure.id;
    const rwy = departureCrossing ? '01R' : crossing ? '28L' : '09';
    const cue = readbackCue(mission.id, {
      radio,
      id,
      rwy,
      cause: entry.causes?.[0],
      kind: 'request',
      text: '',
    });
    const line = authorizeCue(cue, registry);
    assert.ok(line, radio);
    assert.equal(authorizeCue({ ...cue, cause: undefined }, registry), null);
    const other = authorizeCue(
      {
        ...cue,
        id: crossing
          ? 'UNITED 234'
          : departureCrossing
            ? 'SINGAPORE 32'
            : arriving
              ? departure.id
              : arrival.id,
      },
      registry,
    );
    if (radio === 'unablePlan') assert.ok(other);
    else assert.equal(other, null);
    assert.equal(
      authorizeCue(
        { ...cue, rwy: departureCrossing ? '28L' : crossing ? '28R' : '27' },
        registry,
      ),
      null,
    );
    const verify = compileReadbackValidation(line.text, line.readbackContext);
    assert.ok(verify(line.text));
    assert.ok(!verify(line.text + ' Cleared for takeoff.'));
  }
});

test('a late runway warning is valid only while traffic is physically present on final', () => {
  const { shift, tower, command, run } = exercise();
  command(arrival.id, 'land');
  command(departure.id, 'lineup');
  run(65);
  const report = shift.events.find((e) => e.radio === 'runwayTraffic');
  assert.ok(report);
  assert.equal(tower.currentReport(shift, report), true);
  const waiting = tower.fresh().planes[departure.id];
  shift.planes[departure.id] = waiting;
  assert.equal(tower.currentReport(shift, report), false);
});

test('an arrival waiting to cross requests its actual runway and asks for Ground after crossing', () => {
  const tower = createTower(practice);
  const shift = tower.fresh();
  const id = 'SINGAPORE 32';
  const runUntil = (target: () => boolean, seconds: number) => {
    const deadline = shift.t + seconds;
    while (!target() && !shift.finished && shift.t < deadline)
      tower.step(shift, 0.25);
    assert(target());
  };
  tower.activate(shift);
  runUntil(() => !!shift.planes[id], 100);
  assert(!tower.command(shift, id, 'land').error);
  const p = shift.planes[id];
  runUntil(() => p.phase === 'holdingCross', 150);
  const reminders = () =>
    shift.events.filter(
      (event) => event.id === id && event.radio === 'crossingReminder',
    );
  runUntil(() => reminders().length === 1, 65);
  const [request] = reminders();
  assert.equal(request.rwy, '28L');
  assert.deepEqual(request.position, { taxiway: p.exitName });
  const cue = readbackCue(shift.mode, request);
  const line = authorizeCue(cue);
  assert.ok(line);
  const valid = compileReadbackValidation(line.text, line.readbackContext);
  assert(valid(line.text));
  assert(!valid(line.text.replace(/ on [A-Za-z ]+\.$/, '.')));
  for (const position of [
    { taxiway: 'ZZ' },
    { taxiway: p.exitName, runway: '28L' },
    'ground',
  ])
    assert.equal(authorizeCue({ ...cue, position }), null);
  assert.match(
    request.text,
    /holding short of runway two eight left, request crossing/i,
  );
  assert(tower.currentReport(shift, request));
  assert(!tower.currentReport(shift, { ...request, rwy: '28R' }));
  assert(
    !shift.events.some(
      (event) => event.id === id && event.radio === 'requestGround',
    ),
  );
  assert(!tower.command(shift, id, 'cross', '28L').error);
  assert(!tower.currentReport(shift, request));
  runUntil(
    () =>
      shift.events.some(
        (event) => event.id === id && event.radio === 'requestGround',
      ),
    120,
  );
  assert.equal(reminders().length, 1);
  assert.deepEqual(replayShift(tower, shift.recording).events, shift.events);
});
