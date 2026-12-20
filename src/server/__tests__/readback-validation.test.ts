import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missions } from '../../scenarios/missions.ts';
import { resolveScenario } from '../../scenarios/scenario.ts';
import { session } from '../../session/registry.ts';
import {
  instruction,
  controllerCue as brookhavenController,
} from '../../legacy/brookhaven/controller-radio.ts';
import {
  pilotPhrases,
  pilotCue as brookhavenPilot,
} from '../../legacy/brookhaven/pilot-radio.ts';
import { compileReadbackValidation } from '../readback-validation.ts';
import { authorizeCue, voiceAPI, wav } from '../voice.ts';

const brookhavenCue = (cue) =>
  cue.station === 'tower' ? brookhavenController(cue) : brookhavenPilot(cue);

function check(
  cue,
  accepted: string[],
  rejected: string[],
  authorize = authorizeCue,
) {
  const line = authorize(cue);
  assert.ok(line, JSON.stringify(cue));
  const matches = compileReadbackValidation(line.text, line.readbackContext);
  assert.ok(matches(line.text), line.text);
  for (const transcript of accepted) assert.ok(matches(transcript), transcript);
  for (const transcript of rejected)
    assert.ok(!matches(transcript), transcript);
}

test('approved pilot and controller lines require every phrase', () => {
  const legacy = [
    'UNITED 2083',
    'JETBLUE 217',
    'DELTA 639',
    'AMERICAN 305',
    'AIRPORT 4',
  ];
  for (const [radio, entry] of Object.entries(pilotPhrases)) {
    for (const id of legacy.filter((id) => entry.voices.includes(id))) {
      for (const cause of 'causes' in entry ? entry.causes : [undefined]) {
        const cue = { radio, id, ...(cause ? { cause } : {}) };
        const line = brookhavenCue(cue);
        assert.ok(line, JSON.stringify(cue));
        check(cue, [], [`${line.text} Roger.`, 'Roger.'], brookhavenCue);
      }
    }
  }
  for (const action of Object.keys(instruction)) {
    const cue = {
      station: 'tower',
      id: 'JETBLUE 217',
      action,
      ...(action === 'taxi' ? { taxiTo: 'hold' } : {}),
    };
    const line = brookhavenCue(cue);
    assert.ok(line, action);
    check(cue, [], [`${line.text} Roger.`, 'Roger.'], brookhavenCue);
  }
});

test('only the addressed flight and the approved traffic lead match', () => {
  check(
    {
      station: 'tower',
      id: 'JETBLUE 217',
      action: 'followLand',
      lead: 'AMERICAN 305',
    },
    [
      'JBU217, follow AAL305, runway 27, cleared to land.',
      'Jet Blue two 17, follow American three oh five, runway two seven, cleared to land.',
    ],
    [
      'American 305, follow JetBlue 217, runway 27, cleared to land.',
      'JetBlue 217, follow United 305, runway 27, cleared to land.',
      'JetBlue 217, follow American 35, runway 27, cleared to land.',
      'JetBlue 2170, follow American 305, runway 27, cleared to land.',
      'JetBlue two one seven nine, follow American 305, runway 27, cleared to land.',
      'JetBlue to one seven, follow American 305, runway 27, cleared to land.',
      'JetBlue 217, follow American 305, runway 27L, cleared to land.',
      'JetBlue 217, follow American 305, runway 28, cleared to land.',
    ],
    brookhavenCue,
  );
  check(
    { radio: 'takeoff', id: 'UNITED 2083' },
    [
      '27 cleared for takeoff, UAL2083.',
      'Two seven cleared for takeoff, United 20 eighty three.',
    ],
    [
      '27 cleared for takeoff, United 283.',
      '27 cleared for takeoff, United twenty eight three.',
    ],
    brookhavenCue,
  );
  check(
    { radio: 'cross', id: 'AIRPORT 4' },
    ['Crossing 27, Ops 4.'],
    ['Crossing 27, Ops for.', 'Crossing 27, Ops 4 bravo.'],
    brookhavenCue,
  );
});

test('wind and frequencies take their values from the approved transmission', () => {
  const matches = compileReadbackValidation(
    'JetBlue two seventeen, wind zero nine zero at one five, runway one eight center. Contact LakeView Departure, one two six point three five zero.',
    { callsign: 'JBU 217' },
  );
  assert.ok(
    matches(
      'JBU217, wind 090 at 15, runway 18C. Contact Lake View Departure, 126.35.',
    ),
  );
  assert.ok(
    matches(
      'JetBlue 217, wind zero niner zero at fifteen, runway 18 center. Contact LakeView Departure 126.350.',
    ),
  );
  for (const text of [
    'JBU217, wind 091 at 15, runway 18C. Contact LakeView Departure, 126.350.',
    'JBU217, wind 090 at 5, runway 18C. Contact LakeView Departure, 126.350.',
    'JBU217, wind 090 at 15, runway 18. Contact LakeView Departure, 126.350.',
    'JBU217, wind 090 at 15, runway 18C. Contact LakeView Departure, 126.305.',
    'JBU217, wind 090 at 15, runway 18C. Contact LakeView Departure, 126.3500.',
    'JBU217, wind 090 at 15, runway 18C. Contact NorCal Departure, 126.350.',
  ])
    assert.ok(!matches(text), text);

  const decimal = compileReadbackValidation('Contact ground 120.300.');
  assert.ok(decimal('Contact ground one two zero point three.'));
  assert.ok(decimal('Contact ground one two zero decimal three.'));
  assert.ok(!decimal('Contact ground one two zero point zero three.'));
});

test('recorded playback uses the window’s callsign and runway assignment', () => {
  const scenario = 'sfoSchedule@1020+60';
  const mission = resolveScenario(missions, scenario);
  assert.ok(mission);
  const flight = Object.entries(mission.fleet).find(
    ([, flight]) => flight.callsign === 'UAL 1243',
  );
  assert.ok(flight);
  const cue = { scenario, id: flight[0], rwy: '28L', radio: 'land' };
  check(
    cue,
    ['Runway 28L cleared to land, UAL1243.'],
    ['Runway 28R cleared to land, UAL1243.'],
  );
  for (const invalid of [
    { ...cue, id: 'UAL 1243' },
    { ...cue, rwy: '28R' },
    { ...cue, scenario: 'sfoSchedule@1080+60' },
  ])
    assert.equal(authorizeCue(invalid), null);
});

test('voiced dialogue verifies generated words and only the assigned callsign', () => {
  const matches = compileReadbackValidation(
    'Holding short of runway zero niner, Southwest one zero nine Juliett X-ray.',
    { callsign: 'SWA 109JX' },
  );
  assert.ok(matches('Holding short of runway 09, SWA109JX.'));
  assert.ok(matches('Holding short of runway 9, Southwest 109 Juliet Xray.'));
  assert.ok(!matches('Holding short of runway 09, SWA109J.'));
  assert.ok(!matches('Holding short of runway 09, SWA109XJ.'));
  assert.ok(!matches('Holding short of runway 09, SWA19JX.'));
  assert.ok(!matches('Crossing runway 09, SWA109JX.'));
  assert.ok(!matches('Holding short of runway 09, SWA109JX. Roger.'));
});

test('the voiced reply route rejects a different call and accepts the approved alias', async (t) => {
  const tower = session('sfoPacific');
  const shift = tower.fresh();
  const id = 'SINGAPORE 32';
  const query = {
    id,
    scenario: shift.mode,
    dialogue: {
      transmission: 'Singapore 32, are you there?',
      situation: tower.pilotSituation(shift.planes[id]),
    },
  };
  const content = 'Affirm';
  const data = Buffer.from(wav([Uint8Array.of(1, 2)], 2)).toString('base64');
  let transcript = 'Affirm, SIA33.';
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const request = JSON.parse(init.body);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: request.audio
            ? { audio: { transcript, data } }
            : { content },
        },
      ],
    });
  });
  const origin = 'https://test.shortfinal.example';
  const env = { OPENAI_API_KEY: 'test-key' };
  const request = () =>
    voiceAPI(
      new Request(origin + '/api/radio/reply', {
        method: 'POST',
        body: JSON.stringify(query),
        headers: { origin, 'content-type': 'application/json' },
      }),
      env,
      'test-player',
    );
  assert.deepEqual(await (await request()).json(), {
    text: 'Affirm, Singapore thirty two.',
    code: 'provider_readback_mismatch',
  });
  transcript = 'Affirm, SIA32.';
  const reply = await request();
  assert.equal(reply.headers.get('Content-Type'), 'audio/wav');
  assert.equal((await reply.arrayBuffer()).byteLength, 46);
});
