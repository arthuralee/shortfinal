import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pilotPhrases, pilotMessage } from '../phraseology/pilot-radio.ts';
import { controllerCue, pilotCue } from '../authorization.ts';
import { session } from '../../session/registry.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import {
  scenario as valleyScenario,
  valleyDepartureEntries,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { createTower } from '../../simulation/tower.ts';
import { groundCheckIn } from '../../simulation/ground-radio.ts';
import { controllerIntentTransmission } from '../controller-transmission.ts';
import { readbackCue } from '../scheduling/readback-api.ts';
import { readbackKey } from '../scheduling/readbacks.ts';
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

test('Tower check-in and clearances name the Valley intersection selected on Ground', () => {
  const flight = {
    ...valleyFlights[1],
    rwy: '27',
    due: 0,
    departureStand: 'north',
  };
  const valley = valleyScenario(valleyDepartureEntries(), [flight]);
  const tower = createTower(valley);
  const registry = radioRegistry(
    radioManifests(new Map([[valley.id, valley]])),
  );
  const speechKeys = [];
  for (const [route, entry] of [
    ['B Z', undefined],
    ['B N2', 'N2'],
  ] as const) {
    const shift = tower.fresh('combined');
    const p = shift.planes[flight.id];
    function waitUntil(ready: () => boolean) {
      while (!ready() && !shift.finished) tower.step(shift, 0.1);
      assert.ok(ready(), route);
    }
    waitUntil(() => p.groundRequest === 'taxi');
    assert.ok(
      tower.execute(shift, flight.id, { action: 'taxi', destination: route })
        .text,
    );
    waitUntil(() => p.groundRequest === 'tower');
    assert.ok(tower.command(shift, flight.id, 'contactTower').text);
    const calls = [];
    for (const key of ['departureCheckIn', 'lineup', 'takeoff']) {
      if (key !== 'departureCheckIn') {
        const call = controllerIntentTransmission(p, { action: key }, valley);
        assert.ok(call);
        assert.equal(
          'departureEntry' in call.cue ? call.cue.departureEntry : undefined,
          entry,
        );
        const controller = controllerCue(call.cue, registry);
        assert.ok(controller);
        assert.equal(controller.text, call.text);
        const controllerMatches = compileReadbackValidation(
          controller.text,
          controller.readbackContext,
        );
        assert.ok(controllerMatches(call.text.replace('November two', 'N2')));
        assert.equal(call.text.includes('at November two'), !!entry);
        calls.push(readbackKey(call.cue));
        assert.ok(tower.command(shift, flight.id, key).text);
      }
      const event = shift.events.findLast((e) => e.radio === key);
      assert.ok(event);
      assert.equal(event.departureEntry, entry);
      assert.equal(event.text.includes('at November two'), !!entry);
      const cue = readbackCue(valley.id, event);
      const speech = pilotCue(cue, registry);
      assert.ok(speech);
      const validates = compileReadbackValidation(
        speech.text,
        speech.readbackContext,
      );
      const numeric = speech.text
        .replace(/two seven/gi, '27')
        .replace(/November two/g, 'N2');
      assert.ok(validates(numeric), numeric);
      if (entry) {
        assert.equal(validates(numeric.replace(' at N2', '')), false);
        assert.equal(validates(numeric.replace(' at N2', ' at N3')), false);
        assert.equal(validates(numeric.replace(/\b27\b/, '09')), false);
      }
      calls.push(readbackKey(cue));
      if (key === 'lineup') waitUntil(() => p.phase === 'lined');
    }
    speechKeys.push(calls);
  }
  assert.ok(speechKeys[0].every((key, i) => key !== speechKeys[1][i]));
});

test('Tower authorizes Foxtrot Two wording only for an eligible assigned departure runway', () => {
  const id = 'UNITED 234';
  const cue = { scenario: mission.id, id, rwy: '28L', departureEntry: 'F2' };
  for (const radio of ['departureCheckIn', 'lineup', 'takeoff'])
    assert.match(pilotCue({ ...cue, radio })?.text ?? '', /at Foxtrot two/);
  assert.ok(controllerCue({ ...cue, station: 'tower', action: 'takeoff' }));
  for (const invalid of [
    { ...cue, rwy: '01R', radio: 'departureCheckIn' },
    { ...cue, rwy: '28R', radio: 'lineup' },
    { ...cue, id: 'SINGAPORE 32', rwy: '28R', radio: 'land' },
    { ...cue, departureEntry: 'C', radio: 'takeoff' },
    { ...cue, departureEntry: 'F3', radio: 'takeoff' },
    { ...cue, radio: 'groundTaxi' },
    { ...cue, radio: 'hold' },
    { ...cue, radio: 'surface', actions: [{ action: 'hold', runway: '28L' }] },
  ])
    assert.equal(pilotCue(invalid), null);
  for (const invalid of [
    { ...cue, station: 'ground', action: 'taxi' },
    { ...cue, station: 'tower', action: 'hold' },
    { ...cue, station: 'tower', action: 'lineup', departureEntry: 'F3' },
    { ...cue, station: 'tower', action: 'lineup', rwy: '28R' },
  ])
    assert.equal(controllerCue(invalid), null);

  const crossing = mission.groundRadio
    .get(id)
    ?.crossings.find((route) => route.length)?.[0];
  assert.ok(crossing);
  const p = tower.fresh('combined').planes[id];
  const checkIn = groundCheckIn(
    {
      ...p,
      controller: 'tower',
      phase: 'holdingCross',
      holdShortRunway: crossing,
      departureEntry: 'F2',
    },
    mission,
  );
  assert.equal(checkIn?.rwy, crossing);
  assert.equal(checkIn.departureEntry, undefined);
  assert.ok(pilotCue(readbackCue(mission.id, checkIn)));
});
