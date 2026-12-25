import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario, register } from '../../scenarios/scenario.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { sayCall } from '../../radio/phraseology/radio-performance.ts';
import { replayShift } from '../replay/recording.ts';
import { createTower } from '../tower.ts';

const mission = defineScenario(sampleDefinition);
const [arrival, departure] = sampleDefinition.traffic;

test('Tower answers exact hails and asks for the full lineup clearance without moving the flight', () => {
  const tower = createTower(mission);
  const host = createShiftHost(tower);
  const controller = host.connect('tower', 'local');
  const send = (transcript: string) => controller.send({ transcript });
  host.start();
  const snapshot = structuredClone(host.view.planes);
  const registry = register([mission]);
  for (const [transcript, radio, pattern] of [
    [
      'Lake Tower, United seventy seven?',
      'goAhead',
      /^Go ahead, United seventy seven\.$/i,
    ],
    [
      'United 77, runway zero nine, land and wait',
      'confirmLineup',
      /Confirm line up and wait, runway zero nine/i,
    ],
    [
      'United 77, land when ready',
      'confirmLineup',
      /Confirm line up and wait, runway zero nine/i,
    ],
    ['United 77, affirmative', 'again', /say again/i],
  ] as const) {
    const count = host.view.events.filter((event) => event.radio).length;
    const result = send(transcript);
    assert.match(result.text ?? '', pattern);
    assert.equal(result.dialogue, undefined);
    assert.equal(result.sequence, undefined);
    const event = host.view.events.at(-1)!;
    assert.equal(event.radio, radio);
    assert.equal(event.kind, 'reply');
    assert.equal(
      host.view.events.filter((item) => item.radio).length,
      count + 1,
    );
    const cue = readbackCue(mission.id, event);
    assert(authorizeCue(cue, registry));
    assert.equal(authorizeCue({ ...cue, rwy: '27' }, registry), null);
    if (radio === 'confirmLineup')
      assert.equal(authorizeCue({ ...cue, id: arrival.id }, registry), null);
  }
  for (const transcript of [
    'affirmative',
    'United 78',
    'United 77 and United 1243',
    'United 77 runway 009 land and wait',
    'United 77 runway 27 land and wait',
    'United 1243 land when ready',
  ]) {
    const result = send(transcript);
    assert.equal(result.text, undefined);
    assert.equal(result.sequence, undefined);
  }
  assert.deepEqual(host.view.planes, snapshot);
  assert.equal(host.playerCommands, 0);
  assert.equal(host.view.score, 0);

  const lineup = 'United 77 runway zero nine line up and wait';
  assert.equal(send(lineup).sequence, 1);
  host.advance(30);
  assert.equal(host.view.planes[departure.id].phase, 'lined');
  const lined = structuredClone(host.view.planes[departure.id]);
  assert.match(
    send(lineup).text ?? '',
    /^Already in position, runway zero nine/i,
  );
  assert.equal(host.view.events.at(-1)?.radio, 'alreadyLined');
  assert.deepEqual(host.view.planes[departure.id], lined);
  assert.equal(host.playerCommands, 1);
  assert.equal(host.view.score, 0);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('an acknowledgement cannot supply a missing clearance or erase a restriction', () => {
  const host = createShiftHost(createTower(mission));
  const seat = host.connect('tower', 'local');
  host.start();
  const lineup = 'runway 09 line up and wait';
  const original = host.preview('United 77 ' + lineup);
  assert.ok(original);
  for (const word of ['affirm', 'affirmative', 'yes']) {
    const prefix = 'United 77, ' + word + ', ';
    assert.deepEqual(host.preview(prefix + lineup), original);
    for (const rest of [
      '',
      'runway 09',
      'line up and wait',
      'runway 27 line up and wait',
      'negative ' + lineup,
      lineup + '?',
      lineup + ' after the arrival',
      'United 1243 ' + lineup,
    ]) {
      const transcript = prefix + rest;
      assert.equal(host.preview(transcript), undefined, transcript);
      const result = seat.send({ transcript });
      assert.equal(result.sequence, undefined, transcript);
      if (result.resolveInstruction)
        assert.ok(result.resolveInstruction(lineup).error, transcript);
    }
  }
  assert.equal(host.playerCommands, 0);
  assert.equal(host.view.planes[departure.id].phase, 'holding');
});

test('a shared callsign needs a unique address for a local pilot reply', () => {
  const traffic = [{ ...arrival, callsign: 'UAL 77' }, departure];
  const tower = createTower(defineScenario({ ...sampleDefinition, traffic }));
  const shift = tower.fresh();
  for (const text of ['United 77', 'United 77 land when ready']) {
    const result = tower.transmit(shift, text);
    assert.match(result.error ?? '', /More than one callsign/);
    assert.equal(result.dialogue, undefined);
  }
  assert(!shift.events.some((event) => event.radio));
  assert.equal(shift.recording.commands.length, 0);
});

test('Ground answers only the pilot actually on its frequency', () => {
  const host = createShiftHost(createTower(practice), 'combined');
  const ground = host.connect('ground', 'local-ground');
  const tower = host.connect('tower', 'local-tower');
  host.start();
  host.advance(60);
  const onGround = Object.values(host.view.planes).find(
    (p) =>
      p.manualGround &&
      (p.controller === 'ground' ||
        (p.controller === 'ramp' && p.phase === 'gate')),
  );
  assert(onGround);
  const p = structuredClone(onGround);
  const callsign = sayCall(p.callsign);
  const reply = ground.send({ transcript: callsign });
  assert.match(reply.text ?? '', /^Go ahead,/);
  assert.equal(reply.dialogue, undefined);
  assert.equal(host.view.events.at(-1)?.frequency, 'ground');
  assert.equal(host.view.events.at(-1)?.radio, 'goAhead');
  assert.equal(tower.send({ transcript: callsign }).text, undefined);
  const arrival = Object.values(host.view.planes).find(
    (p) => p.controller === 'tower',
  );
  assert(arrival);
  assert.equal(
    ground.send({ transcript: sayCall(arrival.callsign) }).text,
    undefined,
  );
  assert.deepEqual(host.view.planes[p.id], p);
  assert.equal(host.playerCommands, 0);
});
