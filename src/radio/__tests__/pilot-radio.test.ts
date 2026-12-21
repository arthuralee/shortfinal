import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pilotPhrases, pilotMessage } from '../phraseology/pilot-radio.ts';
import { controllerCue, pilotCue } from '../authorization.ts';
import { session } from '../../session/registry.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
const tower = session('sfoPacific');
const { mission } = tower;
test('every reviewed pilot phrase is authorized for a real operation and requires the complete readback', () => {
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

    for (const cause of entry.causes ?? [undefined]) {
      let exercised = false;
      for (const id of mission.assignments.keys()) {
        for (const rwy of Object.keys(mission.airport.directions)) {
          for (const holdRunway of radio === 'crossHold'
            ? Object.keys(mission.airport.directions)
            : [undefined]) {
            const event = pilotMessage(
              id,
              radio,
              cause,
              rwy,
              mission,
              holdRunway,
            );
            if (!event) continue;
            const cue = {
              scenario: mission.id,
              id,
              radio,
              rwy,
              cause,
              holdRunway,
            };
            const line = pilotCue(cue);
            assert(line, JSON.stringify(cue));
            assert.equal(
              line.text,
              event.text.replace(/[,.;:]+(?=\s+\S)/g, ''),
            );
            assert.equal(pilotCue({ ...cue, scenario: undefined }), null);
            assert.equal(pilotCue({ ...cue, cause: 'not-approved' }), null);
            const match = compileReadbackValidation(
              line.text,
              line.readbackContext,
            );
            assert(match(line.text));
            assert(!match(line.text + ' Roger.'));
            if (cause)
              assert.equal(pilotCue({ ...cue, cause: undefined }), null);
            exercised = true;
          }
        }
      }
      assert(exercised, radio + ' ' + cause);
    }
  }
});
test('check-in and controller-ordered go-around use different approved cues', () => {
  const s = tower.fresh();
  tower.activate(s);
  const id = 'SINGAPORE 32';
  assert(s.events.some((e) => e.id === id && e.radio === 'visual' && !e.cause));
  assert(tower.command(s, id, 'around').text);
  assert(
    s.events.some((e) => e.id === id && e.radio === 'goAround' && e.cause),
  );
  for (const radio of ['airborne', 'sight', 'takeoff', 'arbitrary text'])
    assert.equal(pilotCue({ scenario: s.mode, id, radio, rwy: '28R' }), null);
});

test('approved controller instructions require the scenario and exact readback', () => {
  for (const [id, actions] of [
    [
      'SINGAPORE 32',
      ['land', 'continue', 'around', 'handoffGround', 'handoff'],
    ],
    ['UNITED 234', ['lineup', 'takeoff', 'hold', 'handoff']],
  ] as const) {
    for (const action of actions) {
      const cue = {
        station: 'tower',
        scenario: mission.id,
        id,
        action,
        rwy: mission.assignments.get(id),
      };
      const line = controllerCue(cue);
      assert(line, action);
      assert.equal(controllerCue({ ...cue, scenario: undefined }), null);
      assert.equal(controllerCue({ ...cue, lead: 'invented' }), null);
      const matches = compileReadbackValidation(
        line.text,
        line.readbackContext,
      );
      assert(matches(line.text));
      assert(!matches(line.text + ' Roger.'));
    }
  }
});
