import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { superseded } from '../../radio/scheduling/frequency.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const lake = createTower(defineScenario(sampleDefinition));
const registry = radioRegistry(
  radioManifests(new Map([[lake.mission.id, lake.mission]])),
);

test('an explicit runway mismatch asks the addressed crew to verify, never silently replaces the runway', () => {
  const tower = session('sfoSchedule@shift-peak');
  const host = createShiftHost(tower, 'tower', () => true);
  const seat = host.connect('tower', 'one');
  host.start();
  host.advance(350);
  const wrong =
    'Southwest four five forty two runway two right cleared to land.';
  assert.equal(host.preview(wrong), undefined);
  const result = seat.send({ transcript: wrong });
  assert.match(result.error ?? '', /assigned runway 28R/);
  assert.equal(result.resolveInstruction, undefined);
  const event = host.view.events.at(-1)!;
  const p = host.view.planes[event.id!];
  assert.equal(p.callsign, 'SWA 4542');
  assert.equal(event.kind, 'reply');
  assert.equal(event.radio, 'verifyRunway');
  assert.match(event.text, /expecting two eight right/);
  const cue = readbackCue(host.view.mode, event);
  const approved = authorizeCue(cue);
  assert.ok(approved && 'style' in approved);
  assert.equal(approved.style, 'clarification');
  assert.equal(authorizeCue({ ...cue, rwy: '02R' }), null);
  host.finishReadback(event);
  host.advance(1);
  assert.equal(
    seat.send({ transcript: 'Southwest 4542 affirmative' }).sequence,
    undefined,
  );
  assert.equal(host.playerCommands, 0);
  const corrected =
    'Southwest 4542 affirmative runway two eight right cleared to land';
  assert.equal(seat.send({ transcript: corrected }).sequence, 1);
  const clearance = host.view.events.at(-1)!;
  assert.ok(superseded(cue, readbackCue(host.view.mode, clearance)));
  host.advance(1);
  assert.equal(p.clear, null);
  host.finishReadback(clearance);
  host.advance(1);
  assert.equal(p.clear, 'land');
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('Lake pilots ask for runway details on final or at the hold, but never pick an ambiguous recipient', () => {
  const host = createShiftHost(lake, 'tower');
  const seat = host.connect('tower', 'one');
  host.start();
  const say = (transcript: string) => seat.send({ transcript });
  for (const text of [
    'United 77 runway 27 line up and wait',
    'United 77 runway 27 cleared for takeoff',
    'United 1243 cleared to land',
  ]) {
    assert.ok(say(text).error);
    const event = host.view.events.at(-1)!;
    assert.equal(event.radio, 'verifyRunway');
    assert.match(event.text, /zero nine/);
    const cue = readbackCue(host.view.mode, event);
    assert.ok(authorizeCue(cue, registry));
    assert.equal(authorizeCue({ ...cue, rwy: '27' }, registry), null);
  }
  for (const text of [
    'United 1243 United 77 runway 27 cleared to land',
    'United 124 runway 27 cleared to land',
    'Yeah 77 runway 27 line up and wait',
  ]) {
    assert.ok(say(text).error);
    assert.equal(host.view.events.at(-1)?.radio, undefined);
  }
  assert.equal(host.playerCommands, 0);
  assert.equal(say('United 77 runway 09 line up and wait').sequence, 1);
  host.advance(1);
  assert.equal(host.view.planes['UAL 77'].phase, 'turning');
});

test('ambiguous Ground instructions ask for the route, never authorize either candidate, and can be corrected', () => {
  const tower = session('sfoSchedule@630+1');
  const host = createShiftHost(tower, 'ground', () => true);
  const ground = host.connect('ground', 'one');
  host.start();
  host.advance(38);
  const say = (text: string) =>
    ground.send({
      transcript: 'United five seventy three, San Francisco Ground, ' + text,
    });
  const refused = say(
    'runway 28R taxi via Alpha Foxtrot Charlie or Alpha Lima Foxtrot Charlie',
  );
  assert.ok(refused.error);
  assert.equal(refused.resolveInstruction, undefined);
  const reply = host.view.events.at(-1)!;
  assert.equal(reply.frequency, 'ground');
  assert.equal(reply.radio, 'verifyTaxiRoute');
  const cue = readbackCue(host.view.mode, reply);
  const approved = authorizeCue(cue);
  assert.ok(approved && 'style' in approved);
  assert.equal(approved.style, 'clarification');
  assert.equal(authorizeCue({ ...cue, rwy: '01L' }), null);
  const p = host.view.planes[reply.id!];
  assert.equal(
    say('runway 28L taxi via Alpha Foxtrot Charlie').sequence,
    undefined,
  );
  assert.equal(host.view.events.at(-1)?.radio, 'verifyRunway');
  host.advance(3);
  assert.equal(p.groundRequest, 'taxi');
  assert.equal(host.playerCommands, 0);
  assert.equal(say('runway 28R taxi via Alpha Foxtrot Charlie').sequence, 1);
  const cleared = host.view.events.at(-1)!;
  assert.ok(superseded(cue, readbackCue(host.view.mode, cleared)));
  assert.equal(p.groundRequest, 'taxi');
  host.finishReadback(cleared);
  host.advance(3);
  assert.equal(p.groundRequest, undefined);
  assert.ok(p.groundSpeed > 0);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
