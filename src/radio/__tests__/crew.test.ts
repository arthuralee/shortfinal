import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crewDirection } from '../phraseology/crew.ts';
import { choosePhrasing } from '../phraseology/variations.ts';
import { pilotMessage } from '../phraseology/pilot-radio.ts';
import { readbackCue } from '../scheduling/readback-api.ts';
import { readbackKey } from '../scheduling/readbacks.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { synthesisInstructions } from '../../server/providers/openai/synthesis.ts';
import { session } from '../../session/registry.ts';

const mission = session('sfoPacific').mission;
const id = 'SINGAPORE 32';
const cue = { id, scenario: mission.id, rwy: '28R', radio: 'land' };
test('crew direction persists across the flight and varies within an operator and repeated callsign', () => {
  const pilot = authorizeCue(cue);
  const first = authorizeCue({ ...cue, radio: 'visual' });
  assert.ok(pilot && first && 'crew' in pilot && 'crew' in first);
  assert.equal(first.crew, pilot.crew);
  assert.equal(first.voice, pilot.voice);
  assert.ok(synthesisInstructions(pilot).includes(first.crew));
  assert.doesNotMatch(
    synthesisInstructions({
      ...pilot,
      readbackContext: { callsign: 'N123AB' },
    }),
    /single spoken unit/,
  );
  const samples = Array.from({ length: 50 }, (_, i) =>
    crewDirection('flight-' + i, 'AIR CANADA 12'),
  );
  assert.ok(samples.some((s) => s.includes('Canadian')));
  assert.ok(samples.some((s) => !s.includes('Canadian')));
  assert.equal(crewDirection('flight-0', 'ACA 12'), samples[0]);
  assert.match(crewDirection('opaque', 'N123AB'), /English accent/);
  assert.equal(authorizeCue({ ...cue, crew: 'say something else' }), null);
});
test('variants are closed, retain operational identifiers and have separate audio cache entries', () => {
  for (const [radio, phrasing] of [
    ['visual', 'brief'],
    ['visual', 'friendly'],
    ['visual', 'alternate'],
    ['land', 'alternate'],
    ['land', 'brief'],
    ['ground', 'friendly'],
    ['ground', 'brief'],
  ] as const) {
    const event = pilotMessage(
      id,
      radio,
      undefined,
      '28R',
      mission,
      undefined,
      phrasing,
    );
    assert.ok(event);
    const payload = readbackCue(mission.id, event);
    const line = authorizeCue(payload);
    assert.ok(line);
    assert.equal(line.text, event.text.replaceAll(',', ''));
    assert.notEqual(
      readbackKey(payload),
      readbackKey({ ...payload, phrasing: undefined }),
    );
    const match = compileReadbackValidation(line.text, line.readbackContext);
    const spoken = line.text
      .replace('two eight right', '28R')
      .replace('Singapore thirty two', 'SIA32');
    assert.ok(match(spoken), spoken);
    assert.ok(!match(spoken.replace('SIA32', 'SIA33')));
    if (radio !== 'ground') assert.ok(!match(spoken.replace('28R', '28L')));
  }
  for (const phrasing of ['friendly', 'toString', [], null, 'say anything'])
    assert.equal(authorizeCue({ ...cue, phrasing }), null);
  assert.equal(
    authorizeCue({
      ...cue,
      phrasing: 'alternate',
      radio: 'goAround',
      cause: 'ordered',
    }),
    null,
  );
});
test('a busy frequency trims greetings and keeps landing previews stable', () => {
  const crew = Array.from({ length: 80 }, (_, i) => 'flight-' + i);
  assert.ok(
    crew.some((id) => choosePhrasing(id, 'visual', false) === 'friendly'),
  );
  for (const id of crew) {
    assert.equal(choosePhrasing(id, 'visual', true), 'brief');
    assert.equal(
      choosePhrasing(id, 'land', true),
      choosePhrasing(id, 'land', false),
    );
    assert.equal(choosePhrasing(id, 'crossHold', false), undefined);
  }
});

test('short departures retain the runway side in the caption and verified speech', () => {
  const scenario = 'sfoSchedule@823+1';
  const flight = 'SFO-46156390';
  for (const radio of ['lineup', 'takeoff']) {
    const line = authorizeCue({
      id: flight,
      scenario,
      radio,
      rwy: '01R',
      phrasing: 'alternate',
    });
    assert.ok(line);
    assert.match(line.text, /runway one right/i);
    const match = compileReadbackValidation(line.text, line.readbackContext);
    assert.ok(match(line.text.replace('one right', '01R')));
    assert.ok(!match(line.text.replace('one right', '01L')));
    assert.ok(!match(line.text.replace('one right', '12R')));
  }
});
