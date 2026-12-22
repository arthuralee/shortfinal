import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { session } from '../src/session/registry.ts';
import { createShiftHost } from '../src/session/shift-host.ts';
import { launchPreview } from './preview.ts';

const cases = [
  ['radio check', 'Singapore 32, are you there?', /^Affirm\b/i],
  [
    'question',
    'Singapore 32, are you cleared to land runway 28 right?',
    /^Negative\b/i,
  ],
  [
    'alternatives',
    'Singapore 32, runway 28 right, cleared to land or continue approach',
    /^Say again\b/i,
  ],
  [
    'negation',
    'Singapore 32, do not land on runway two eight right',
    /^Say again\b/i,
  ],
  [
    'landing',
    'Singapore 32, you are cleared to land on runway two eight right.',
    'land',
  ],
  [
    'departure',
    'American 1022, make the switch to NorCal Departure, thank you.',
    'departure',
  ],
  [
    'crossings',
    'United 901, you may cross runway 01L then cross runway 01R but stop short of runway 28L',
    'crossSequence',
  ],
] as const;

const { url, close } = await launchPreview(
  fileURLToPath(new URL('../', import.meta.url)),
  true,
);
try {
  for (const [name, transcript, expected] of cases) {
    const scheduled = name === 'departure' || name === 'crossings';
    const host = createShiftHost(
      session(scheduled ? 'sfoSchedule@810+30' : 'sfoPacific'),
    );
    const seat = host.connect('tower', 'local');
    host.start();
    if (name === 'departure') {
      host.advance(241);
      assert(
        seat.send({
          transcript: 'American 1022 runway 01L cleared for takeoff',
        }).sequence,
      );
      host.advance(103);
    }
    if (name === 'crossings') host.advance(542);
    const before = host.playerCommands;
    const { id, dialogue, resolveInstruction } = seat.send({ transcript });
    assert(dialogue && resolveInstruction, name);
    const response = await fetch(url + '/api/radio/reply', {
      method: 'POST',
      headers: { Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        scenario: host.view.mode,
        dialogue: { ...dialogue, textOnly: true },
      }),
    });
    assert.equal(response.status, 200, name);
    const result = await response.json();
    const outcome = result.instruction
      ? resolveInstruction(result.instruction)
      : undefined;
    if (expected instanceof RegExp) {
      assert.equal(host.playerCommands, before, name);
      assert.equal(result.instruction, undefined, name);
      assert.match(result.text, expected, name);
    } else {
      assert.equal(outcome?.sequence, before + 1, name);
      assert.equal(host.view.events.at(-1)?.radio, expected, name);
    }
    console.log('PASS live dialogue', name);
  }
} finally {
  await close();
}
