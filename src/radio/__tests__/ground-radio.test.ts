import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineScenario } from '../../scenarios/scenario.ts';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import {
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
const taxi = { action: 'taxi', destination: 'A via L' };
const valley = createTower(valleyExpansion).fresh('combined');
const arrival = valley.planes['valley-arrival'];
const crossing = { action: 'crossInactive', runway: '26' };

test('Ground parses only a complete available instruction addressed to one live flight', () => {
  const choices: CommandIntent[] = [
    taxi,
    { action: 'holdTaxi' },
    { action: 'resumeTaxi' },
    { action: 'contactTower' },
    { action: 'holdPushback' },
    { action: 'releasePushback' },
  ];
  const parse = (text: string) =>
    parseGround(text, ground.planes, practice, () => choices);
  const id = departure.id;
  assert.deepEqual(
    parse(
      'Ground, United two thirty four, taxi to runway two eight left via Alpha Lima.',
    ),
    { id, ...taxi },
  );
  assert.deepEqual(parse('Taxi runway 28L via A via L, United 234.'), {
    id,
    ...taxi,
  });
  for (const [text, action] of [
    ['hold position', 'holdTaxi'],
    ['continue taxi', 'resumeTaxi'],
    ['contact tower one one eight point seven', 'contactTower'],
    ['contact tower on 118.700', 'contactTower'],
    ['hold pushback', 'holdPushback'],
    ['pushback approved', 'releasePushback'],
  ])
    assert.deepEqual(parse('United 234, ' + text), { id, action });
  for (const text of [
    'United 235, taxi via Alpha Lima',
    'United 234, taxi to runway 28R via A Lima',
    'United 234, taxi via Alfa',
    'United 234, taxi via AL',
    'United 234, taxi via',
    'United 234, taxi to',
    'United 234, taxi via A Lima but hold',
    'United 234, taxi to runway 28L runway 28R via A Lima',
    'United 234, taxi to via A Lima',
    'United 234, contact Tower 121.8',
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
    'San Francisco ground, runway 01R taxi via A',
    'San Francisco ground, runway 01R taxi via A / A1',
    'San Francisco ground, runway 01R taxi via A A1 then hold position',
  ])
    assert.ok(parse('Delta 977, ' + instruction).error, instruction);
});

test('Ground requires an explicit route when several taxi routes are available', () => {
  const parse = (text: string) =>
    parseGround('United 234, ' + text, ground.planes, practice, () => [
      taxi,
      { action: 'taxi', destination: 'G' },
    ]);
  for (const text of ['taxi', 'taxi to runway 28L', 'runway 28L taxi'])
    assert.match(parse(text).error ?? '', /more than one route/i, text);
  for (const text of ['taxi via', 'taxi to', 'runway 28L taxi via'])
    assert.ok(parse(text).error, text);
  assert.deepEqual(parse('runway 28L taxi via A L'), {
    id: departure.id,
    ...taxi,
  });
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
    () => [taxi],
  );
  assert.deepEqual(defaultIntent, { id: departure.id, action: 'taxi' });
  assert.deepEqual(
    groundReadback(departure, { action: 'taxi' }, practice),
    pilotEvent,
  );
  assert.equal(
    controllerIntentTransmission(departure, { action: 'taxi' }, practice)?.text,
    transmission.text,
  );
  const cue = readbackCue(practice.id, pilotEvent);
  const pilot = authorizeCue(cue, registry);
  assert.ok(pilot);
  const valid = compileReadbackValidation(pilot.text, pilot.readbackContext);
  assert.ok(valid('Taxi to runway 28 left via A Lima, United 234.'));
  assert.equal(valid('Taxi to runway 28 left via A Mike, United 234.'), false);
  assert.equal(valid('Taxi to runway 28 right via A Lima, United 234.'), false);
  assert.equal(valid('Taxi to runway 28 left via A Lima, United 235.'), false);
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
