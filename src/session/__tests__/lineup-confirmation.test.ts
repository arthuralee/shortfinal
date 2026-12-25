import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { createShiftHost } from '../shift-host.ts';
import { session } from '../registry.ts';

const lake = createTower(defineScenario(sampleDefinition));
const question = 'United 77 runway zero nine land and wait.';
const answer = 'United seventy-seven, affirmative.';
function setup(audio = false) {
  const host = createShiftHost(lake, 'tower', () => audio);
  const seat = host.connect('tower', 'local');
  host.start();
  const say = (transcript: string) => seat.send({ transcript });
  const ask = () => {
    assert.match(say(question).text ?? '', /Confirm line up and wait/i);
    const event = host.view.events.at(-1)!;
    assert.equal(event.radio, 'confirmLineup');
    return event;
  };
  return { host, seat, say, ask };
}

test('a delivered question permits one addressed confirmation, with the usual readback delay and replay', () => {
  const { host, say, ask } = setup(true);
  const p = host.view.planes['UAL 77'];
  const event = ask();
  assert.equal(host.preview(answer), undefined);
  assert.equal(host.playerCommands, 0);
  assert.ok(host.currentReport(event));
  host.advance(3);
  host.finishReadback(event);
  host.advance(9);
  const before = host.snapshot();
  const preview = host.preview(answer);
  assert.equal(preview?.radio, 'lineup');
  assert.deepEqual(host.preview(answer), preview);
  assert.deepEqual(host.snapshot(), before);
  const reply = say(answer);
  assert.equal(reply.sequence, 1);
  assert.equal(reply.dialogue, undefined);
  assert.equal(host.currentReport(event), false);
  assert.equal(host.view.events.at(-2)?.text, 'YOU · ' + answer);
  const readback = host.view.events.at(-1)!;
  assert.deepEqual(readback, preview);
  assert.deepEqual(host.view.recording.commands[0].intent, {
    action: 'lineup',
    runway: '09',
  });
  host.advance(3);
  assert.equal(p.phase, 'holding');
  assert.equal(say(answer).sequence, undefined);
  host.finishReadback(readback);
  host.advance(1);
  assert.equal(p.phase, 'turning');
  assert.equal(host.playerCommands, 1);
  assert.deepEqual(
    replayShift(lake, host.view.recording).planes,
    host.view.planes,
  );
});

test('the pending question expires or is consumed by another Tower transmission, even an invalid one', () => {
  for (const text of [
    'affirmative',
    'United 1243 affirmative',
    'United 77 affirmative?',
    'United 77 negative',
    'United 77 affirmative runway 27',
    'United 77 affirmative after landing traffic',
    'United 77 and United 1243 affirmative',
    'United 77 roger',
    'United 77 affirmative, correction',
    'United 77 are you ready for departure?',
  ]) {
    const { host, ask, say } = setup();
    ask();
    assert.equal(say(text).sequence, undefined, text);
    assert.equal(say(answer).sequence, undefined, text);
    assert.equal(host.playerCommands, 0);
  }
  for (const invalidate of [
    ({ host }: ReturnType<typeof setup>) => host.advance(21),
    ({ host }: ReturnType<typeof setup>) => {
      host.pause(true);
      host.pause(false);
    },
    ({ host, seat }: ReturnType<typeof setup>) => {
      seat.disconnect();
      host.connect('tower', 'relief').send({ transcript: answer });
    },
    ({ seat }: ReturnType<typeof setup>) => {
      seat.offer('relief').accept('relief').send({ transcript: answer });
    },
  ]) {
    const current = setup();
    const event = current.ask();
    invalidate(current);
    assert.equal(current.host.currentReport(event), false);
    assert.equal(current.say(answer).sequence, undefined);
    assert.equal(current.host.playerCommands, 0);
  }
});

test('no runway authority from a dropped question, missing runway, or late playback callback', () => {
  for (const dropped of [true, false]) {
    const { host, say, ask } = setup(true);
    const event = ask();
    if (dropped) host.finishReadback(event, false);
    assert.equal(say(answer).sequence, undefined);
    host.finishReadback(event);
    assert.equal(say(answer).sequence, undefined);
    assert.equal(host.playerCommands, 0);
  }
  const { say } = setup();
  assert.equal(say('United 77 land when ready').sequence, undefined);
  assert.equal(say(answer).sequence, undefined);
});

test('a Ground reply or a transmitter change cannot confirm a Tower question', () => {
  const host = createShiftHost(lake, 'combined');
  const ground = host.connect('ground', 'g');
  const tower = host.connect('tower', 't');
  host.start();
  assert.equal(
    ground.send({ transcript: 'United 77 monitor tower' }).sequence,
    1,
  );
  assert.match(tower.send({ transcript: question }).text ?? '', /Confirm/);
  assert.equal(ground.send({ transcript: answer }).sequence, undefined);
  host.setTransmitOn('ground');
  host.setTransmitOn('both');
  assert.equal(tower.send({ transcript: answer }).sequence, undefined);
  assert.equal(host.playerCommands, 1);
});

test('United 901 at 28L can answer its own lineup question at 13:13', () => {
  const tower = session('sfoSchedule@810+30');
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(542);
  const say = (transcript: string) => seat.send({ transcript });
  assert.equal(
    say('United 901 cross runway 01L cross runway 01R hold short runway 28L')
      .sequence,
    1,
  );
  host.advance(239);
  const p = Object.values(host.view.planes).find((p) => p.flight === 'UAL901')!;
  assert.match(
    say('United nine zero one, runway two eight left, land and wait.').text ??
      '',
    /Confirm/,
  );
  host.advance(12);
  assert.equal(say('United niner zero one, affirmative.').sequence, 2);
  assert.equal(p.phase, 'turning');
  assert.equal(p.clear, 'lineup');
  assert.equal(host.view.events.at(-1)?.rwy, '28L');
});
