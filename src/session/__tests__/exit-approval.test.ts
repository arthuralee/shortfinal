import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scenario,
  valleyExpansion,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { createShiftHost } from '../shift-host.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';

const field = structuredClone(valleyExpansion.airport);
const exits = field.directions['27'].routes!.exits!;
field.directions['27'].routes!.exits = {
  A3: {
    ...exits.Z7,
    exit: [
      [1390, 0],
      [1330, -30],
      [435, -95],
    ],
  },
  ...exits,
};
const mission = scenario(field, [valleyFlights[0]]);
const tower = createTower(mission);
const approval = 'United fifty five, Zulu seven approved';
function setup(audio = false, mode: 'combined' | 'tower' = 'tower') {
  const host = createShiftHost(tower, mode, () => audio);
  const seat = host.connect('tower', 'local');
  host.start();
  const say = (transcript: string) => seat.send({ transcript });
  const p = host.view.planes['valley-arrival'];
  assert.equal(say('United 55 runway two seven cleared to land').sequence, 1);
  host.finishReadback(host.view.events.at(-1)!);
  while (host.view.t < 100 && p.phase !== 'rolling') host.advance(0.1);
  assert.equal(p.phase, 'rolling');
  function ask() {
    const result = say('United 55 exit at Alpha three, cross runway two six');
    assert.deepEqual(result.exitRefusal, { exit: 'A3', alternative: 'Z7' });
    assert.equal(result.sequence, undefined);
    const event = host.view.events.at(-1)!;
    assert.equal(event.radio, 'unableExit');
    return event;
  }
  return { host, p, ask, say, seat };
}

test('a delivered counteroffer permits only the named exit, with a fresh readback, movement and replay', () => {
  const { host, p, ask, say } = setup(true);
  const event = ask();
  assert.equal(host.preview(approval), undefined);
  const voice = authorizeCue(
    readbackCue(mission.id, event),
    new Map([[mission.id, mission]]),
  )!;
  assert.match(voice.text, /unable alfa three we can make zulu seven/i);
  const validate = compileReadbackValidation(voice.text, voice.readbackContext);
  assert.ok(validate(voice.text));
  assert.ok(!validate(voice.text.replace(/zulu/i, 'Tango')));
  host.advance(1);
  assert.ok(host.currentReport(event));
  host.finishReadback(event);
  const preview = host.preview(approval);
  assert.deepEqual(preview?.actions, [{ action: 'exit', exit: 'Z7' }]);
  assert.equal(say(approval).sequence, 2);
  assert.deepEqual(host.view.events.at(-1), preview);
  host.advance(0.5);
  assert.equal(p.requestedExit, undefined);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(0.5);
  assert.equal(p.requestedExit, 'Z7');
  host.advance(60);
  assert.equal(p.exitName, 'Z7');
  assert.equal(p.nextCrossingRunway, '26');
  assert.equal(p.crossingRunway, undefined);
  assert.equal(host.playerCommands, 2);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('the addressed approval goes to Tower in combined mode and expires on frequency change', () => {
  const { host, ask, say } = setup(false, 'combined');
  ask();
  assert.equal(host.voiceSeat(approval), 'tower');
  assert.equal(host.preview(approval)?.actions?.[0].exit, 'Z7');
  host.setTransmitOn('ground');
  assert.equal(host.preview(approval), undefined);
  host.setTransmitOn('tower');
  assert.equal(say(approval).sequence, undefined);
});

test('Tower rejects missing, ambiguous, stale, interrupted or mismatched exit approvals', () => {
  for (const text of [
    'United 55 affirmative',
    'United 55 approved',
    'United 55 Alpha three approved',
    'United 55 Zulu seven approved?',
    'United 55 Zulu seven approved after traffic',
    'United 54 Zulu seven approved',
    'Zulu seven approved',
  ]) {
    const { ask, say, host } = setup();
    ask();
    assert.equal(say(text).sequence, undefined, text);
    assert.equal(say(approval).sequence, undefined);
    assert.equal(host.playerCommands, 1);
  }
  for (const elapsed of [0, 21, 45]) {
    const { host, say, ask } = setup(true);
    const event = ask();
    host.finishReadback(event, elapsed !== 0);
    host.advance(elapsed);
    assert.equal(say(approval).sequence, undefined);
  }
  const { host, say, seat, p } = setup();
  assert.equal(say(approval).sequence, undefined);
  assert.ok(
    seat.send({ id: p.id, intent: { action: 'exit', destination: 'A3' } })
      .exitRefusal,
  );
  assert.equal(say('United 55 approved Zulu seven').sequence, 2);
  assert.equal(host.playerCommands, 2);
});

test('next right follows braking limits and keeps the crossing limit at Valley', () => {
  const { host, p, say } = setup(true);
  for (const words of [
    'next left',
    'right on Alpha three',
    'right on Zulu seven after traffic',
    'right or left',
    'right on Bravo',
  ]) {
    const result = say('United 55 ' + words);
    assert.equal(result.sequence, undefined, words);
  }
  const result = say(
    'United 55 take the next available right hold short of runway two six',
  );
  assert.equal(result.sequence, 2);
  const event = host.view.events.at(-1)!;
  assert.deepEqual(event.actions, [
    { action: 'exit', exit: 'Z7' },
    { action: 'hold', runway: '26' },
  ]);
  host.advance(1);
  assert.equal(p.requestedExit, undefined);
  host.finishReadback(event);
  host.advance(60);
  assert.equal(p.exitName, 'Z7');
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.crossingRunway, undefined);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
