import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineScenario } from '../../scenarios/scenario.ts';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import {
  scenario as valleyScenario,
  valleyDepartureEntries,
  valleyExpansion,
  valleyFlights,
  valleyRecorded,
} from '../../certification/fixtures/valley.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { missions } from '../../scenarios/missions.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { scheduleWindowId } from '../../scenarios/window.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { session } from '../../session/registry.ts';
import {
  groundCheckIn,
  groundReadback,
  parseGround,
} from '../../simulation/ground-radio.ts';
import { createTower } from '../../simulation/tower.ts';
import type { Aircraft, CommandIntent } from '../../simulation/types.ts';
import { controllerIntentTransmission } from '../controller-transmission.ts';
import { groundRoutePattern } from '../phraseology/ground-radio.ts';
import { readbackCue } from '../scheduling/readback-api.ts';

const practice = missions.get('sfoPacific')!;
const ground = createTower(practice).fresh('combined');
const departure = ground.planes['UNITED 234'];
const taxi = { action: 'taxi', destination: 'Y A L F F2' };
const charlie = { action: 'taxi', destination: 'Y A L F C' };
const valley = createTower(valleyExpansion).fresh('combined');
const arrival = valley.planes['valley-arrival'];
const crossing = { action: 'crossInactive', runway: '26' };

test('Ground parses only a complete available instruction addressed to one live flight', () => {
  const choices: CommandIntent[] = [
    taxi,
    { action: 'holdTaxi' },
    { action: 'resumeTaxi' },
    { action: 'contactTower' },
    { action: 'monitorTower' },
    { action: 'holdPushback' },
    { action: 'releasePushback' },
  ];
  const parse = (text: string) =>
    parseGround(text, ground.planes, practice, () => choices);
  const id = departure.id;
  assert.deepEqual(
    parse(
      'Ground, United two thirty four, taxi to runway two eight left via Yankee Alpha Lima Foxtrot Foxtrot two.',
    ),
    { id, ...taxi },
  );
  assert.deepEqual(parse('Taxi runway 28L via Y via A L F F2, United 234.'), {
    id,
    ...taxi,
  });
  for (const [text, action] of [
    ['hold position', 'holdTaxi'],
    ['continue taxi', 'resumeTaxi'],
    ['contact tower one one eight point seven', 'contactTower'],
    ['contact tower on 118.700', 'contactTower'],
    ['monitor tower', 'monitorTower'],
    ['monitor tower on 118.700', 'monitorTower'],
    ['monitor tower one one eight point seven', 'monitorTower'],
    ['hold pushback', 'holdPushback'],
    ['pushback approved', 'releasePushback'],
  ])
    assert.deepEqual(parse('United 234, ' + text), { id, action });
  for (const text of [
    'United 235, taxi via Yankee Alpha Lima Foxtrot Foxtrot two',
    'United 234, taxi to runway 28R via Y A Lima F F2',
    'United 234, taxi via Alfa',
    'United 234, taxi via AL',
    'United 234, taxi via',
    'United 234, taxi to',
    'United 234, taxi via Y A Lima F F2 but hold',
    'United 234, taxi to runway 28L runway 28R via Y A Lima F F2',
    'United 234, taxi to via Y A Lima F F2',
    'United 234, contact Tower 121.8',
    'United 234, monitor Tower 121.8',
    'United 234, monitor Tower and cross 28L',
    'United 234, hold position?',
  ])
    assert.ok(parse(text).error, text);
  const duplicate = {
    ...departure,
    id: 'different-flight',
    controller: 'tower' as const,
  };
  assert.match(
    parseGround(
      'United 234, taxi via Alfa Lima',
      { ...ground.planes, [duplicate.id]: duplicate },
      practice,
      (p) => (p.id === id ? choices : []),
    ).error ?? '',
    /more than one callsign/i,
  );
});

test('Ground parses a runway-first taxi clearance with the local station after the callsign', () => {
  const tower = session('sfoSchedule@810+30');
  const shift = tower.fresh('combined');
  while (shift.t < 119) tower.step(shift, Math.min(0.05, 119 - shift.t));
  const flight = shift.schedule.find((entry) => entry.flight === 'DAL977');
  assert.ok(flight);
  const parse = (text: string) =>
    parseGround(text, shift.planes, tower.mission, tower.actionOptions);
  const expected = { id: flight.id, action: 'taxi', destination: 'A A1' };
  assert.deepEqual(
    parse(
      'Delta nine seventy-seven, San Francisco ground, runway zero one right, taxi via Alpha, Alpha one.',
    ),
    expected,
  );
  assert.deepEqual(
    parse('SFO Ground, Delta 977, runway 01R taxi via A A1'),
    expected,
  );
  for (const instruction of [
    'Valley Ground, runway 01R taxi via A A1',
    'San Francisco ground, runway 01L taxi via A A1',
    'San Francisco ground, runway 01R taxi via A / A1',
    'San Francisco ground, runway 01R taxi via A A1 then hold position',
  ])
    assert.ok(parse('Delta 977, ' + instruction).error, instruction);
});

test('Ground requires an explicit route when several taxi routes are available', () => {
  const parse = (text: string) =>
    parseGround('United 234, ' + text, ground.planes, practice, () => [
      taxi,
      charlie,
      { action: 'taxi', destination: 'Y A G L F C' },
    ]);
  for (const text of ['taxi', 'taxi to runway 28L', 'runway 28L taxi'])
    assert.match(parse(text).error ?? '', /more than one route/i, text);
  for (const text of ['taxi via', 'taxi to', 'runway 28L taxi via'])
    assert.ok(parse(text).error, text);
  assert.deepEqual(parse('runway 28L taxi via Y A L F F2'), {
    id: departure.id,
    ...taxi,
  });
});

test('Ground uses the default entry when the final taxiway is omitted', () => {
  const parse = (via: string, ...routes: string[]) =>
    parseGround(
      'United 234, runway 28L taxi via ' + via,
      ground.planes,
      practice,
      () => routes.map((destination) => ({ action: 'taxi', destination })),
    );
  assert.deepEqual(parse('Y A L F', taxi.destination, charlie.destination), {
    id: departure.id,
    ...charlie,
  });
  for (const [via, routes] of [
    ['Y A L F', [taxi.destination]],
    ['Y A F', [taxi.destination]],
    ['Foxtrot two', [taxi.destination]],
  ] as const)
    assert.match(
      parse(via, ...routes).error ?? '',
      /unavailable or ambiguous/i,
    );
});

test('Ground distinguishes an explicit runway entry from the taxi route', () => {
  const parse = (instruction: string) =>
    parseGround('United 234 ' + instruction, ground.planes, practice, () => [
      taxi,
      charlie,
    ]);
  for (const [instruction, expected] of [
    ['taxi to runway 28L', charlie],
    ['taxi to runway 28L at Charlie via Y A L F', charlie],
    ['taxi to runway 28L at Foxtrot two via Y A L F', taxi],
    ['runway 28L at F2 taxi via Y A L F', taxi],
    ['taxi to runway 28L via Y A L F at Foxtrot two', taxi],
    ['taxi via Y A L F to runway 28L at F2', taxi],
    ['taxi runway 28L at F2', taxi],
  ] as const)
    assert.deepEqual(parse(instruction), { id: departure.id, ...expected });
  for (const instruction of [
    'taxi to runway 28R at F2 via Y A L F',
    'taxi to runway 28L at Bravo via Y A L F',
    'taxi to runway 28L at Foxtrot two via Y A L F C',
    'taxi to runway 28L at Charlie via Y A L F F2',
    'taxi to runway 28L at Charlie via Y A L F at Foxtrot two',
    'taxi to runway 28L at F2 via Y A L',
  ])
    assert.ok(parse(instruction).error, instruction);
});

test('Ground uses Valley’s named entries and assigned runway', () => {
  const flight = {
    ...valleyFlights[1],
    rwy: '27',
    due: 0,
    departureStand: 'north',
  };
  const mission = valleyScenario(valleyDepartureEntries(), [flight]);
  const tower = createTower(mission);
  const state = tower.fresh('combined');
  const p = state.planes[flight.id];
  while (state.t < 120 && p.groundRequest !== 'taxi') tower.step(state, 0.05);
  assert.equal(p.groundRequest, 'taxi');
  const parse = (text: string) =>
    parseGround(text, state.planes, mission, tower.actionOptions);
  const station = 'Valley Ground, United fifty five, ';
  const instruction = station + 'taxi to runway two seven';
  assert.equal(parse(instruction + ' via Bravo').destination, 'B Z');
  const alternate = parse(instruction + ' at November two via Bravo');
  assert.equal(alternate.destination, 'B N2');
  assert.ok(parse(instruction + ' at Charlie via Bravo').error);
  assert.ok(parse(instruction + ' at Zulu via Bravo November two').error);
  assert.ok(parse(station + 'taxi runway 09 at November two via Bravo').error);
  assert.ok(parse('United 56, taxi runway 27 at N2 via B').error);
  const event = groundReadback(
    p,
    { action: 'taxi', destination: alternate.destination },
    mission,
  );
  assert.ok(event);
  const cue = readbackCue(mission.id, event);
  const registry = radioRegistry(
    radioManifests(new Map([[mission.id, mission]])),
  );
  const speech = authorizeCue(cue, registry);
  assert.ok(speech);
  const validates = compileReadbackValidation(
    speech.text,
    speech.readbackContext,
  );
  assert.ok(validates('Taxi to runway 27 via B N2, United 55.'));
  assert.equal(validates('Taxi to runway 27 via B Z, United 55.'), false);
});

test('Ground does not infer the taxiway that leads to a departure crossing', () => {
  const destination = 'Y A G L F F2';
  const defaultDestination = 'Y A G L F C';
  const permission = practice.groundRadio.get(departure.id);
  assert.ok(
    permission?.crossings[permission.routes.indexOf(destination)]?.length,
  );
  const parse = (via: string, ...routes: string[]) =>
    parseGround(
      'United 234, runway 28L taxi via ' + via,
      ground.planes,
      practice,
      () => routes.map((route) => ({ action: 'taxi', destination: route })),
    );
  assert.deepEqual(parse(destination, destination, taxi.destination), {
    id: departure.id,
    action: 'taxi',
    destination,
  });
  assert.deepEqual(
    parse('Yankee Alpha Golf Lima Foxtrot', destination, defaultDestination),
    { id: departure.id, action: 'taxi', destination: defaultDestination },
  );
  assert.match(
    parse('Yankee Alpha Lima Foxtrot', destination, defaultDestination).error ??
      '',
    /unavailable or ambiguous/i,
  );
  assert.deepEqual(parse('Y A G L F at F2', destination, taxi.destination), {
    id: departure.id,
    action: 'taxi',
    destination,
  });
  assert.match(
    parse(taxi.destination, destination).error ?? '',
    /unavailable or ambiguous/i,
  );
  assert.match(
    parse('Y A L F at F2', destination).error ?? '',
    /unavailable or ambiguous/i,
  );
  assert.deepEqual(parse(taxi.destination, destination, taxi.destination), {
    id: departure.id,
    ...taxi,
  });
  const tower = session(practice.id);
  const state = tower.fresh('combined');
  while (state.t < 36) tower.step(state, Math.min(0.05, 36 - state.t));
  assert.deepEqual(
    parseGround(
      'UAL234 runway 28L taxi via Yankee Alpha Golf Lima Foxtrot',
      state.planes,
      tower.mission,
      tower.actionOptions,
    ),
    { id: departure.id, action: 'taxi', destination: defaultDestination },
  );
});

test('Ground crossing and Tower transfer use the second airport’s runway geometry and frequency', () => {
  const parse = (text: string, choices: CommandIntent[]) =>
    parseGround(text, valley.planes, valleyExpansion, () => choices);
  assert.deepEqual(
    parse('Valley Ground, United fifty five, cross runway two six', [crossing]),
    { id: arrival.id, ...crossing },
  );
  assert.deepEqual(
    parse('United fifty five, Valley Ground, cross runway two six', [crossing]),
    { id: arrival.id, ...crossing },
  );
  assert.ok(parse('United 55 cross runway two five', [crossing]).error);
  assert.ok(
    parse('United 55 cross runway two six', [{ action: 'contactTower' }]).error,
  );
  assert.deepEqual(
    parse('United 55 contact tower 120.3', [{ action: 'contactTower' }]),
    { id: arrival.id, action: 'contactTower' },
  );
  assert.ok(
    parse('United 55 contact tower 118.7', [{ action: 'contactTower' }]).error,
  );
  const atCrossing: Aircraft = {
    ...arrival,
    groundRequest: 'crossing',
    controller: 'ground',
    holdShortRunway: '26',
  };
  assert.match(
    groundCheckIn(atCrossing, valleyExpansion)?.text ?? '',
    /Valley Ground.*two six, request crossing/,
  );
  assert.equal(
    groundCheckIn({ ...atCrossing, controller: 'tower' }, valleyExpansion)
      ?.cause,
    'ground-return',
  );
  const reciprocal = defineScenario({
    ...valleyExpansion,
    traffic: valleyFlights,
    active: [...valleyExpansion.active, '08'],
    airport: {
      ...valleyExpansion.airport,
      directions: {
        ...valleyExpansion.airport.directions,
        '08': { pavement: 'near', reverse: true },
      },
    },
  });
  assert.equal(groundReadback(atCrossing, crossing, reciprocal), undefined);
  assert.equal(
    groundCheckIn(atCrossing, reciprocal)?.radio,
    'groundTowerRequest',
  );
});

test('Ground synthesis accepts only scenario-scoped cue fields and equivalent readbacks', () => {
  const records = new Map([
    [practice.id, practice],
    [valleyRecorded.id, valleyRecorded],
  ]);
  const registry = radioRegistry(radioManifests(records));
  const transmission = controllerIntentTransmission(departure, taxi, practice);
  assert.ok(transmission);
  const controller = authorizeCue(transmission.cue, registry);
  assert.ok(controller);
  assert.equal(controller.text, transmission.text);
  assert.equal(controller.voice, 'alloy');
  const pilotEvent = groundReadback(departure, taxi, practice);
  assert.ok(pilotEvent);
  const defaultIntent = parseGround(
    'United 234, taxi to runway 28L',
    ground.planes,
    practice,
    () => [taxi, charlie],
  );
  assert.deepEqual(defaultIntent, { id: departure.id, ...charlie });
  const defaultRoute = practice.groundRoutes.get(departure.id)?.label;
  assert.ok(defaultRoute);
  assert.deepEqual(
    groundReadback(departure, { action: 'taxi' }, practice),
    groundReadback(departure, { ...taxi, destination: defaultRoute }, practice),
  );
  const defaultTransmission = controllerIntentTransmission(
    departure,
    { action: 'taxi' },
    practice,
  );
  assert.ok(defaultTransmission);
  assert.equal(
    defaultTransmission.text,
    controllerIntentTransmission(
      departure,
      { ...taxi, destination: defaultRoute },
      practice,
    )?.text,
  );
  assert.equal(
    authorizeCue(defaultTransmission.cue, registry)?.text,
    defaultTransmission.text,
  );
  const cue = readbackCue(practice.id, pilotEvent);
  const pilot = authorizeCue(cue, registry);
  assert.ok(pilot);
  const valid = compileReadbackValidation(pilot.text, pilot.readbackContext);
  assert.ok(valid('Via Y A Lima F F2 for runway 28 left, United 234.'));
  assert.equal(valid('Via A Mike for runway 28 left, United 234.'), false);
  assert.equal(
    valid('Via Y A Lima F F2 for runway 28 right, United 234.'),
    false,
  );
  assert.equal(
    valid('Via Y A Lima F F2 for runway 28 left, United 235.'),
    false,
  );
  for (const unauthorised of [
    { ...cue, destination: 'M' },
    { ...cue, rwy: '28R' },
    { ...cue, cause: 'ordered' },
    { ...transmission.cue, destination: 'G' },
    { ...transmission.cue, station: 'tower' },
    { ...transmission.cue, scenario: valleyRecorded.id },
    { ...transmission.cue, action: 'holdTaxi' },
  ])
    assert.equal(authorizeCue(unauthorised, registry), null);

  const crossingEvent = groundReadback(arrival, crossing, valleyExpansion);
  assert.ok(crossingEvent);
  const pilotCrossing = readbackCue(valleyRecorded.id, crossingEvent);
  assert.ok(authorizeCue(pilotCrossing, registry));
  assert.equal(authorizeCue({ ...pilotCrossing, rwy: '27' }, registry), null);
  assert.equal(
    authorizeCue(
      {
        ...pilotCrossing,
        scenario: scheduleWindowId(valleyRecorded.id, 9 * 60, 1),
      },
      registry,
    ),
    null,
  );
});

test('Taxi routes retain each named taxiway and untraced airports carry no route label', () => {
  for (const [label, spoken] of [
    ['F C', 'foxtrot charlie'],
    ['G C', 'golf charlie'],
  ]) {
    const route = new RegExp('^' + groundRoutePattern(label) + '$');
    assert.ok(route.test(spoken));
    assert.ok(route.test(label.toLowerCase()));
    assert.equal(route.test(label.toLowerCase().replace(' ', '')), false);
    assert.equal(route.test('charlie'), false);
  }
  const lake = defineScenario(sampleDefinition);
  const state = createTower(lake).fresh('combined');
  const flight = state.planes['UAL 77'];
  assert.ok(flight);
  const registry = radioRegistry(radioManifests(new Map([[lake.id, lake]])));
  const intent = { action: 'taxi' };
  const event = groundReadback(flight, intent, lake);
  assert.ok(event);
  assert.equal(event.destination, undefined);
  assert.match(event.text, /Taxi to runway zero nine/);
  assert.ok(authorizeCue(readbackCue(lake.id, event), registry));
  assert.equal(
    groundReadback(flight, { ...intent, destination: 'F' }, lake),
    undefined,
  );
  assert.equal(
    groundReadback(flight, { action: 'crossInactive', runway: '09' }, lake),
    undefined,
  );
  const namedTaxi = { action: 'taxi', destination: 'A A1' };
  const parse = (text: string) =>
    parseGround(
      'United 77, Lake Ground, runway 09 taxi via ' + text,
      state.planes,
      lake,
      () => [namedTaxi],
    );
  assert.ok(parse('Alpha').error);
  assert.deepEqual(parse('Alpha Alpha one'), { id: flight.id, ...namedTaxi });
  assert.ok(parse('Alpha at Alpha one').error);
});

test('Recorded SFO Ground radio authorizes only complete spoken routes for each assigned departure runway', () => {
  const registry = radioRegistry(
    radioManifests(
      new Map([
        ['sfoSchedule', missions.get('sfoSchedule')!],
        [practice.id, practice],
      ]),
    ),
  );
  for (const [window, id, time, runway, route, other, sample] of [
    [
      'sfoSchedule@1200+1',
      'SFO-46158231',
      71,
      '01L',
      'A M',
      'Bravo',
      'Taxi to runway 01 left via Alpha Mike, United 2409.',
    ],
    [
      'sfoSchedule@1200+1',
      'SFO-46158231',
      71,
      '01L',
      'B',
      'Alpha Mike',
      'Taxi to runway 01 left via Bravo, United 2409.',
    ],
    [
      'sfoSchedule@810+30',
      'SFO-46156409',
      119,
      '01R',
      'A A1',
      'Alpha',
      'Taxi to runway 01 right via Alpha Alpha one, Delta 977.',
    ],
    [
      'sfoPacific',
      'UNITED 234',
      36,
      '28L',
      'Y A L F C',
      'Y A L F F2',
      'Via Yankee Alpha Lima Foxtrot Charlie for runway 28 left, United 234.',
    ],
    [
      'sfoPacific',
      'UNITED 234',
      36,
      '28L',
      'Y A L F F2',
      'Y A L F C',
      'Via Yankee Alpha Lima Foxtrot F2 for runway 28 left, United 234.',
    ],
    [
      'sfoSchedule@630+1',
      'SFO-46155078',
      32,
      '28R',
      'A L F C',
      'A F C',
      'Taxi to runway 28 right via Alpha Lima Foxtrot Charlie, United 573.',
    ],
  ] as const) {
    const tower = session(window);
    const shift = tower.fresh('combined');
    while (shift.t < time) tower.step(shift, Math.min(0.05, time - shift.t));
    const p = shift.planes[id];
    assert.ok(p, id);
    const intent = { action: 'taxi', destination: route };
    const event = groundReadback(p, intent, tower.mission);
    const controller = controllerIntentTransmission(p, intent, tower.mission);
    assert.ok(event && controller, runway + ' ' + route);
    assert.equal(authorizeCue(controller.cue, registry)?.text, controller.text);
    const cue = readbackCue(window, event);
    const speech = authorizeCue(cue, registry);
    assert.ok(speech, route);
    const valid = compileReadbackValidation(
      speech.text,
      speech.readbackContext,
    );
    assert.ok(valid(event.text));
    assert.ok(valid(sample), sample);
    const different = sample.replace(/(?<=via ).+?(?= for runway|,)/i, other);
    assert.notEqual(different, sample);
    assert.equal(valid(different), false, different);
    assert.equal(authorizeCue({ ...cue, destination: 'Z' }, registry), null);
    assert.equal(
      authorizeCue({ ...cue, rwy: runway === '01L' ? '01R' : '01L' }, registry),
      null,
    );
    if (window === 'sfoSchedule@1200+1')
      assert.equal(
        authorizeCue({ ...cue, scenario: 'sfoSchedule@1201+1' }, registry),
        null,
      );
  }
});

test('SFO arrivals request and read back the ramp in both game and synthesized radio', () => {
  const flight: Aircraft = {
    ...ground.planes['SINGAPORE 32'],
    controller: 'ground',
    phase: 'vacated',
    groundRequest: 'taxi',
  };
  const intent = { action: 'taxi' };
  const registry = radioRegistry(
    radioManifests(new Map([[practice.id, practice]])),
  );
  const tx = controllerIntentTransmission(flight, intent, practice);
  assert.ok(tx);
  assert.match(tx.text, /taxi to the ramp[.]/);
  assert.equal(authorizeCue(tx.cue, registry)?.text, tx.text);
  for (const text of [tx.text, 'Singapore 32, taxi to parking']) {
    assert.deepEqual(
      parseGround(text, { [flight.id]: flight }, practice, () => [intent]),
      { id: flight.id, ...intent },
    );
  }
  const request = groundCheckIn(flight, practice);
  const readback = groundReadback(flight, intent, practice);
  assert.ok(request && readback);
  assert.match(request.text, /request taxi to the ramp[.]/);
  assert.match(readback.text, /^Taxi to the ramp, Singapore/);
  for (const event of [request, readback]) {
    const cue = authorizeCue(readbackCue(practice.id, event), registry);
    assert.ok(cue);
    assert.match(cue.text, /taxi to the ramp/i);
    assert.ok(
      compileReadbackValidation(cue.text, cue.readbackContext)(event.text),
    );
  }
  assert.match(
    groundReadback(arrival, intent, valleyExpansion)!.text,
    /^Taxi to parking,/,
  );
  assert.ok(
    parseGround('United 234, taxi to the ramp', ground.planes, practice, () => [
      taxi,
    ]).error,
  );
});
