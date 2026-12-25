import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { radioCallPattern } from '../phraseology/radio-performance.ts';
import { parseGround } from '../../simulation/ground-radio.ts';
import { createTower } from '../../simulation/tower.ts';

test('mixed number groups address exactly one flight on both frequencies', () => {
  const mission = defineScenario({
    ...sampleDefinition,
    traffic: [
      {
        ...sampleDefinition.traffic[0],
        id: 'test-flight',
        callsign: 'SKW 3216',
      },
    ],
  });
  const tower = createTower(mission);
  const { planes } = tower.fresh();
  const id = 'test-flight';
  const first = planes[id];
  const ground = (transcript: string, traffic = planes) =>
    parseGround(transcript, traffic, mission, () => [{ action: 'holdTaxi' }]);
  for (const number of [
    'three two sixteen',
    '32 sixteen',
    'three 2 16',
    'thirty two one six',
    'three twenty one six',
  ]) {
    const callsign = 'SkyWest ' + number;
    assert.deepEqual(
      tower.parse(callsign + ', runway 09 cleared to land', planes),
      {
        id,
        action: 'land',
        runway: '09',
      },
    );
    assert.deepEqual(ground('Hold position, ' + callsign), {
      id,
      action: 'holdTaxi',
    });
  }
  assert.deepEqual(
    tower.parse(
      'SkyWest three two sixteen go around, correction, runway 09 cleared to land',
      planes,
    ),
    { id, action: 'land', runway: '09' },
  );

  for (const number of [
    'three two seventeen',
    'three twenty six',
    'three two sixteen seven',
    'three two sixteen seventeen',
    'three two sixteen Bravo',
    'three two',
  ]) {
    const callsign = 'SkyWest ' + number;
    const landing = callsign + ', runway 09 cleared to land';
    assert.equal(tower.addressedPilot(landing, planes), undefined, landing);
    assert.match(
      tower.parse(landing, planes).error ?? '',
      /full callsign.*individual digits/i,
      landing,
    );
    assert.match(
      ground(callsign + ', hold position').error ?? '',
      /full callsign.*individual digits/i,
      callsign,
    );
  }
  const suffix = { ...first, id: 'suffix', callsign: 'SKW 3216A' };
  const withSuffix = { ...planes, suffix };
  const alpha = 'SkyWest three two sixteen Alpha, runway 09 cleared to land';
  assert.equal(tower.parse(alpha, withSuffix).id, suffix.id);
  assert.equal(tower.addressedPilot(alpha, withSuffix), suffix.id);
  assert.equal(
    tower.addressedPilot(
      'SkyWest three two sixteen Alpha Bravo, go around',
      withSuffix,
    ),
    undefined,
  );

  const duplicate = { ...first, id: 'duplicate' };
  const doubled = { ...planes, duplicate };
  assert.equal(
    tower.addressedPilot('SkyWest three two sixteen, go around', doubled),
    undefined,
  );
  assert.match(
    tower.parse('SkyWest three two sixteen, go around', doubled).error ?? '',
    /more than one callsign/i,
  );
  assert.match(
    ground('SkyWest three two sixteen, hold position', doubled).error ?? '',
    /more than one callsign/i,
  );
  assert.match(
    tower.parse(
      'SkyWest three two sixteen, go around, SkyWest 3216 Alpha',
      withSuffix,
    ).error ?? '',
    /more than one callsign/i,
  );
});

test('a single complete instruction can start inside the transcript on either frequency', () => {
  const mission = defineScenario(sampleDefinition);
  const tower = createTower(mission);
  const { planes } = tower.fresh();
  const id = 'UAL 77';
  const parse = (prefix: string, live = planes) =>
    tower.parse(prefix + ' runway 09 cleared for takeoff', live);
  const ground = (prefix: string, live = planes) =>
    parseGround(prefix + ' hold position', live, mission, () => [
      { action: 'holdTaxi' },
    ]);
  assert.deepEqual(parse('You, United seventy-seven, Lake Tower,'), {
    id,
    action: 'takeoff',
    runway: '09',
  });
  assert.deepEqual(ground('You United 77 Lake Ground'), {
    id,
    action: 'holdTaxi',
  });
  for (const prefix of [
    'You United',
    'You United 78',
    'You United 77 eight',
    'Alaska 570 United 77',
    'Porter six seventy two United 77',
    'do not United 77',
    'disregard United 77',
    'hold position United 77',
    'please confirm United 77',
    'after that arrival United 77',
    'can I say United 77',
    'if able United 77',
    'wait for United 77',
    'runway 27 United 77',
    'do not taxi United 77',
    'don’t United 77',
    'unless advised United 77',
    'You United 77 United 1243',
    'United 77 you',
    'You are United 77',
  ]) {
    assert.ok(parse(prefix).error, prefix);
    assert.ok(ground(prefix).error, prefix);
  }
  assert.equal(parse('U... United seventy seven').action, 'takeoff');
  assert.equal(ground('U-United 77').action, 'holdTaxi');
  assert.ok(parse('You know, it is seventy seven').error);
  const different = { ...planes, [id]: { ...planes[id], callsign: 'DAL 77' } };
  assert.equal(
    parse('Uh give me a second, Delta 77', different).action,
    'takeoff',
  );
  assert.equal(ground('De... Delta 77', different).action, 'holdTaxi');
  assert.equal(parse('Okay, uh, United 77').action, 'takeoff');
  assert.equal(ground('Let me see, United 77').action, 'holdTaxi');
  assert.ok(
    tower.parse('uh United 77 runway 09 cleared for takeoff if able', planes)
      .error,
  );
  assert.ok(
    tower.parse(
      'uh United 77 runway 09 cleared for takeoff or line up and wait',
      planes,
    ).error,
  );
  assert.ok(
    tower.parse('uh United 77 runway 09 cleared for takeoff?', planes).error,
  );
  assert.ok(tower.parse('uh United 77 runway 09', planes).error);
  assert.ok(
    tower.parse(
      'uh United 77 runway 09 cleared for takeoff, United 1243',
      planes,
    ).error,
  );
  const duplicate = { ...planes, extra: { ...planes[id], id: 'extra' } };
  assert.ok(parse('You United 77', duplicate).error);
  assert.ok(ground('You United 77', duplicate).error);
  const carrier = {
    ...planes,
    [id]: { ...planes[id], callsign: 'YOU UNITED 77' },
  };
  assert.equal(parse('You United 77', carrier).id, id);
  const both = { ...planes, extra: { ...carrier[id], id: 'extra' } };
  assert.ok(parse('You United 77', both).error);
  assert.ok(ground('You United 77', both).error);
});

test('retry feedback reports the heard number and requests individual digits', () => {
  const tower = createTower(defineScenario(sampleDefinition));
  const { planes } = tower.fresh();
  for (const [transcript, heard] of [
    [
      'Porter six seven eight two wind zero niner zero at five, cleared to land',
      'Porter 6782',
    ],
    [
      'United eight sixteen nine, runway two eight left, cleared to land',
      'United 8169',
    ],
    [
      'United one niner fifteen, runway two eight left, cleared to land',
      'United 1915',
    ],
    ['United seven zero nine one, cleared for takeoff', 'United 7091'],
    ['Southwest thirty five', 'Southwest 35'],
  ]) {
    assert.equal(
      tower.parse(transcript, planes).error,
      'Heard ' +
        heard +
        '. Say again with the full callsign, using individual digits.',
    );
  }
  assert.match(
    tower.parse('eight sixty nine, cleared to land', planes).error ?? '',
    /^Say again.*full callsign/,
  );
});

test('plural departure handoff retains the station frequency and rejects extra restrictions', () => {
  const mission = defineScenario({
    ...sampleDefinition,
    airport: {
      ...sampleDefinition.airport,
      departure: 'LakeView Departure',
      departureFrequency: '126.350',
    },
  });
  const tower = createTower(mission);
  const { planes } = tower.fresh();
  const p = Object.values(planes)[0];
  assert.ok(p.callsign);
  const parse = (wording: string) =>
    tower.parse(p.callsign + ', ' + wording, planes);
  for (const wording of [
    'contact departures on 126.350',
    'switch to LakeView departures, one two six point three five',
  ])
    assert.deepEqual(parse(wording), { id: p.id, action: 'handoff' });
  assert.equal(
    parse('contact LakeView departures on 126.355').error,
    'Say again departure frequency.',
  );
  for (const wording of [
    'contact NorCal departures on 126.350',
    'contact departures on 126.350 after crossing runway 09',
    'contact departures on 126.350 climb to five thousand',
  ])
    assert.ok(parse(wording).error, wording);
});

test('recorded SFO departures execute exact voice commands through the Tower seat', () => {
  for (const [window, flight, callsign, runway, handoff] of [
    [
      '829',
      'SKW3216',
      'SkyWest three two sixteen',
      'zero one left',
      'contact NorCal departures',
    ],
    [
      '831',
      'ASA42',
      'Alaska fourty-two',
      'zero one right',
      'contact departures',
    ],
  ]) {
    const host = createShiftHost(session('sfoSchedule@' + window + '+1'));
    const tower = host.connect('tower', 'local');
    const row = host.view.schedule.find((entry) => entry.flight === flight);
    assert.ok(row);
    host.start();
    while (host.view.t < 350 && host.view.planes[row.id]?.phase !== 'holding')
      host.advance(1);
    assert.equal(host.view.planes[row.id].phase, 'holding');
    for (const [transcript, error] of [
      [
        callsign + ' seven, runway ' + runway + ', cleared for takeoff',
        /individual digits/,
      ],
      [
        callsign + ', runway zero two eight left, cleared for takeoff',
        /say again the runway/i,
      ],
    ] as const) {
      assert.equal(host.preview(transcript), undefined);
      assert.match(tower.send({ transcript }).error ?? '', error);
    }
    assert.equal(host.playerCommands, 0);
    assert.equal(host.view.planes[row.id].phase, 'holding');
    const takeoff = callsign + ', runway ' + runway + ', cleared for takeoff';
    const preview = host.preview(takeoff);
    assert.equal(preview?.id, row.id);
    assert.equal(tower.send({ transcript: takeoff }).text, preview?.text);
    host.advance(60);
    assert.equal(host.view.planes[row.id].phase, 'airborne');
    const result = tower.send({ transcript: callsign + ', ' + handoff });
    assert.ok(result.text, result.error);
    assert.equal(host.view.planes[row.id].controller, 'departure');
    assert.equal(host.playerCommands, 2);
  }
});

test('the SFO live microphone fixture needs both the correct runway and complete landing instruction', () => {
  const host = createShiftHost(session('sfoSchedule@552+1'));
  const tower = host.connect('tower', 'local');
  host.start();
  host.advance(90);
  const wrong = 'Singapore thirty-two runway eight left cleared to land.';
  const partial = 'Singapore thirty-two runway two eight left cleared.';
  for (const text of [wrong, partial])
    assert.equal(host.preview(text), undefined);
  assert.match(
    tower.send({ transcript: wrong }).error ?? '',
    /assigned runway 28L/i,
  );
  const { resolveInstruction } = tower.send({ transcript: partial });
  assert.ok(resolveInstruction);
  assert.match(
    resolveInstruction('runway 28L cleared to land').error ?? '',
    /full instruction/i,
  );
  assert.equal(host.playerCommands, 0);
  assert.equal(
    tower.send({
      transcript: 'Singapore thirty-two runway two eight left cleared to land.',
    }).sequence,
    1,
  );
});

test('interleaved previews can scan the same callsign independently', () => {
  const text = 'United nineer zero one, hold short';
  const first = radioCallPattern('UAL 901');
  assert.ok(first.exec(text));
  const cursor = first.lastIndex;
  assert.equal(radioCallPattern('UAL 901').exec(text)?.index, 0);
  assert.equal(
    radioCallPattern('UAL 901').test('United nineer zero two'),
    false,
  );
  assert.equal(first.lastIndex, cursor);
  assert.equal(first.exec(text), null);
});

test('a controller pronoun does not disambiguate two flights that differ by an I suffix', () => {
  const tower = createTower(defineScenario(sampleDefinition));
  const { planes } = tower.fresh();
  const text = 'United 77 I would like you to line up and wait runway 09';
  assert.equal(tower.addressedPilot(text, planes), 'UAL 77');
  assert.equal(
    tower.addressedPilot('United 77 I line up and wait runway 09', planes),
    undefined,
  );
  const traffic = {
    ...planes,
    other: { ...planes['UAL 77'], id: 'other', callsign: 'UAL 77I' },
  };
  assert.equal(tower.addressedPilot(text, traffic), undefined);
  assert.match(
    tower.parse(text, traffic).error ?? '',
    /more than one callsign/i,
  );
});

test('for runway can start a clause but cannot select one of two matching numbers', () => {
  const tower = createTower(defineScenario(sampleDefinition));
  const { planes } = tower.fresh();
  const text = 'United seven seven for runway zero nine cleared for takeoff';
  assert.equal(tower.addressedPilot(text, planes), 'UAL 77');
  assert.equal(
    tower.addressedPilot(
      'United seven seven four runway zero nine cleared for takeoff',
      planes,
    ),
    undefined,
  );
  const traffic = {
    ...planes,
    other: { ...planes['UAL 77'], id: 'other', callsign: 'UAL 774' },
  };
  assert.equal(tower.addressedPilot(text, traffic), undefined);
  assert.match(
    tower.parse(text, traffic).error ?? '',
    /more than one callsign/i,
  );
});
