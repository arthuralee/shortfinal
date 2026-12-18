import assert from 'node:assert/strict';
import { pilotPhrases, pilotMessage } from '../pilot-radio.ts';
import { authorizeCue } from '../../server/voice.ts';
import {
  pilotEvent,
  event,
  step,
  fresh,
  command,
  ARR,
  DEP,
  OPS,
} from '../../game/sim.ts';

for (const [radio, entry] of Object.entries(pilotPhrases)) {
  assert.match(
    entry.source.url,
    /^https:\/\/(data\.ntsb\.gov|www\.ntsb\.gov|huggingface\.co)\//,
  );
  assert(
    entry.source.locator.length > 15,
    'source must identify a turn or sample',
  );
  assert(
    [
      'human',
      'asr',
      'asr-user-reviewed-wording',
      'user-requested-wording',
    ].includes(entry.source.transcription),
  );
  assert(['normal', 'unusual'].includes(entry.category));
  for (const id of entry.voices) {
    if (
      ![
        'UNITED 2083',
        'JETBLUE 217',
        'DELTA 639',
        'AMERICAN 305',
        'AIRPORT 4',
      ].includes(id)
    )
      continue; // SFO matrix is tested with actual shift cues.
    const cause = entry.causes?.[0],
      cue = { radio, id, ...(cause ? { cause } : {}) };
    const msg = pilotMessage(id, radio, cause),
      spoken = authorizeCue(cue);
    assert(msg && spoken, radio);
    assert.equal(spoken.text, msg.text.replace(/[,.;:]+(?=\s+\S)/g, ''));
  }
}
assert.equal(pilotMessage(ARR, 'any words I want'), null);
assert.equal(
  pilotMessage(DEP, 'airborne'),
  null,
  'incident-only report is not a production cue',
);
assert.equal(
  authorizeCue({ radio: 'goAround', id: ARR }),
  null,
  'unusual cue requires cause',
);
assert.equal(
  authorizeCue({ radio: 'goAround', id: ARR, cause: 'normal-takeoff' }),
  null,
);
assert.equal(
  authorizeCue({ radio: 'takeoff', id: DEP, cause: 'ordered' }),
  null,
);
assert.equal(pilotMessage(DEP, 'visual'), null);
assert.equal(pilotMessage(OPS, 'land'), null);
const routes = ['evening', 'field', 'sequence', 'late'];
for (const mode of routes) {
  for (const queued of [false, true]) {
    const s = fresh(mode);
    assert.throws(
      () => event(s, 'request', 'new unsourced speech', ARR),
      /Use pilotEvent/,
    );
    pilotEvent(s, ARR, 'goAround', 'request', 'ordered');
    assert(!s.events.length, 'unusual cue also requires actual sim state');
    pilotEvent(s, ARR, 'visual');
    pilotEvent(s, DEP, 'hold');
    if (mode === 'field') pilotEvent(s, OPS, 'requestCross');
    if (queued) {
      command(s, ARR, 'land');
      command(s, 'DELTA 639', 'push');
      if (mode === 'field') command(s, OPS, 'cross');
      else command(s, DEP, 'lineup');
    }
    for (let i = 0; i < 2600; i++) step(s, 0.05);
    for (const e of s.events) {
      if (e.kind === 'request' || e.kind === 'clearance') {
        assert(e.radio, 'no free text on the radio');
        assert.equal(e.text, pilotMessage(e.id, e.radio, e.cause).text);
        assert(
          authorizeCue({
            id: e.id,
            radio: e.radio,
            ...(e.cause ? { cause: e.cause } : {}),
          }),
        );
        assert.equal(!!e.cause, pilotPhrases[e.radio].category === 'unusual');
      } else
        assert(!e.radio, 'simulator notices must not go through synthesis');
    }
  }
}
console.log(
  'PASS: simulator and voice endpoint share a closed, cited pilot phrase catalog.',
);

const routine = fresh();
assert(command(routine, ARR, 'land').text);
for (let i = 0; i < 1400; i++) step(routine, 0.05);
assert(
  !routine.events.some((e) => e.cause),
  'normal arrival path must not emit an unusual call',
);
const commanded = fresh();
assert(command(commanded, ARR, 'around').text);
assert.equal(commanded.events.at(-1).cause, 'ordered');
