import { replayShift } from '../replay/recording.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineScenario, register } from '../../scenarios/scenario.ts';
import { createSessions } from '../../session/registry.ts';
import { controllerCue } from '../../radio/authorization.ts';
import { pilotCue } from '../../radio/authorization.ts';
import { missions } from '../../scenarios/missions.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { authorizeCue } from '../../server/voice.ts';

import { sampleDefinition } from '../../certification/fixtures/lake.ts';

const sample = defineScenario(sampleDefinition);

test('readback verification uses the new airport’s approved runway and callsign', () => {
  const flight = { ...sampleDefinition.traffic[0], callsign: 'SWA 109JX' };
  const mission = defineScenario({ ...sampleDefinition, traffic: [flight] });
  const registry = register([mission]);
  const cue = { scenario: mission.id, id: flight.id, rwy: '09' };
  for (const [request, text] of [
    [{ ...cue, radio: 'visual' }, 'Tower, SWA109JX, visual for 09.'],
    [
      { ...cue, station: 'tower', action: 'land' },
      'Southwest 109 Juliet Xray, runway 9, cleared to land.',
    ],
  ] as const) {
    const approved = authorizeCue(request, registry);
    assert.ok(approved);
    const matches = compileReadbackValidation(
      approved.text,
      approved.readbackContext,
    );
    assert.ok(matches(text));
    assert.ok(!matches(text.replace(/\b(?:09|9)\b/, '27')));
    assert.ok(!matches(text.replace('109', '110')));
    assert.equal(authorizeCue({ ...request, rwy: '27' }, registry), null);
  }
});

test('a second airport uses the same mission loader, engine, parser and radio contracts', () => {
  const registry = register([...missions.values(), sample]);
  const tower = createSessions(registry)('lake'),
    s = tower.fresh();
  assert(!missions.has('lake'));
  assert.equal(s.airport, 'LKE');
  assert.equal(tower.taxiPaths().length, 3);
  tower.activate(s);
  const p = s.planes['UAL 1243'];
  assert.equal(p.airframe, 'narrow');
  assert.equal(s.planes['UAL 77'].airframe, 'widebody');
  assert.deepEqual([p.x, p.z], [-4800, 80]);
  assert.match(s.events.find((e) => e.id === p.id).text, /zero nine/);
  assert(
    tower.parse('United 1243 runway 28 left cleared to land', s.planes).error,
  );
  const cmd = tower.parse(
    'Lake Tower, United 1243 runway zero nine cleared to land',
    s.planes,
  );
  assert.equal(cmd.action, 'land');
  assert.match(tower.command(s, cmd.id, cmd.action).text, /zero nine/);
  const pilot = { id: p.id, scenario: 'lake', radio: 'land', rwy: '09' };
  assert.match(pilotCue(pilot, registry).text, /zero nine/);
  assert.equal(pilotCue(pilot), null);
  assert.equal(
    pilotCue({ ...pilot, scenario: 'sfoHistorical' }, registry),
    null,
  );
  assert.equal(pilotCue({ ...pilot, radio: 'cross' }, registry), null);
  const tx = {
    station: 'tower',
    scenario: 'lake',
    id: 'UAL 77',
    action: 'handoff',
    rwy: '09',
  };
  assert.match(controllerCue(tx, registry).text, /Lakeside Departure/);
  assert.equal(controllerCue({ ...tx, rwy: '28L' }, registry), null);
  assert.equal(controllerCue({ ...tx, action: 'land' }, registry), null);
  assert.equal(controllerCue(tx), null);
  for (let i = 0; i < 1700; i++) tower.step(s, 0.05);
  assert.equal(p.phase, 'rolling');
  assert(tower.occupied(s, '09'));
  assert.throws(
    () =>
      defineScenario({
        ...sampleDefinition,
        traffic: [{ ...sampleDefinition.traffic[0], rwy: '28L' }],
      }),
    /Invalid traffic/,
  );
});

test('another airport can route departures from one stand without SFO data', () => {
  const departure = { ...sampleDefinition.traffic[1], departureStand: 'A1' };
  const scenario = defineScenario({
    ...sampleDefinition,
    airport: {
      ...sampleDefinition.airport,
      ground: {
        turns: { push: ['apron'] },
        segments: {
          push: [
            [300, -250],
            [220, -250],
          ],
          apron: [
            [220, -250],
            [190, -200],
            [130, -100],
            [90, -10],
          ],
        },
        stands: {
          A1: { pushback: 'push', departures: { '09': ['apron'] } },
        },
      },
    },
    traffic: [departure, { ...departure, id: 'UAL 88' }],
  });
  const tower = createSessions(register([scenario]))(scenario.id);
  const shift = tower.fresh();
  const lead = shift.planes[departure.id];
  assert.equal<string>(lead.phase, 'gate');
  assert.deepEqual([lead.x, lead.z], [300, -250]);
  assert.equal(shift.planes['UAL 88'], undefined);
  tower.activate(shift);
  assert(!shift.events.some((event) => event.radio === 'departureCheckIn'));
  while (!shift.finished && lead.phase !== 'holding') tower.step(shift, 0.05);
  assert.equal(lead.phase, 'holding');
  assert.equal(lead.controller, 'tower');
  assert.deepEqual([lead.x, lead.z], [90, -10]);
  const second = shift.planes['UAL 88'];
  assert.equal(
    second.controller,
    ['gate', 'pushing'].includes(second.phase) ? 'ramp' : 'ground',
  );
  assert.match(
    shift.events.find((event) => event.radio === 'departureCheckIn').text,
    /Lake Tower.*holding short.*zero nine/,
  );
  assert(tower.command(shift, lead.id, 'takeoff').text);
});

test('arrival radio uses the crossing target and validates consecutive hold limits on the same exit', () => {
  const arrival = { ...sampleDefinition.traffic[0], rwy: '09R' };
  const scenario = defineScenario({
    ...sampleDefinition,
    airport: {
      ...sampleDefinition.airport,
      pavements: {
        south: sampleDefinition.airport.pavements['09'],
        middle: { start: [3000, -120], end: [0, -120] },
        north: { start: [3000, -320], end: [0, -320] },
      },
      directions: {
        '09R': {
          pavement: 'south',
          routes: {
            entry: {
              queue: [[2700, 90]],
              feed: [[2910, 90]],
              line: [[2872, 0]],
            },
            exits: {
              A: {
                exit: [
                  [1500, 0],
                  [1450, 90],
                ],
                crossings: [
                  { runway: '09C', points: [[1450, 280]] },
                  { runway: '09L', points: [[1450, 480]] },
                ],
                ground: [[1300, 480]],
              },
            },
          },
        },
        '09C': { pavement: 'middle' },
        '09L': { pavement: 'north' },
      },
    },
    active: ['09R', '09C', '09L'],
    traffic: [arrival],
  });
  const registry = register([scenario]);
  const target = { id: arrival.id, scenario: scenario.id, rwy: '09L' };
  const tower = { ...target, station: 'tower', action: 'cross' };
  assert.match(
    controllerCue(tower, registry).text,
    /cross runway zero nine left/,
  );
  assert.match(
    controllerCue({ ...tower, action: 'hold' }, registry).text,
    /hold short of runway zero nine left/,
  );
  assert.equal(controllerCue({ ...tower, rwy: '09R' }, registry), null);
  assert.equal(controllerCue({ ...tower, action: 'land' }, registry), null);
  assert.match(
    pilotCue({ ...target, radio: 'cross' }, registry).text,
    /zero nine left/,
  );
  const combined = {
    ...target,
    radio: 'crossHold',
    rwy: '09C',
    holdRunway: '09L',
  };
  assert.match(
    pilotCue(combined, registry).text,
    /Cross zero nine center hold short zero nine left/,
  );
  assert.equal(
    pilotCue({ ...combined, rwy: '09L', holdRunway: '09C' }, registry),
    null,
  );
  assert.equal(pilotCue({ ...combined, holdRunway: '09R' }, registry), null);

  const engine = createSessions(registry)(scenario.id);
  const shift = engine.fresh();
  const plane = shift.planes[arrival.id];
  const waitForHold = (runway: string) => {
    while (!shift.finished && plane.phase !== 'holdingCross')
      engine.step(shift, 0.05);
    assert.equal(plane.phase, 'holdingCross');
    assert.equal(plane.nextCrossingRunway, runway);
    assert(!engine.occupied(shift, runway));
  };
  assert(engine.command(shift, arrival.id, 'land').text);
  waitForHold('09C');
  assert(engine.command(shift, arrival.id, 'cross', '09L').error);
  const plan = engine.parse(
    'United 1243 cross runway 09C and hold short of runway 09L',
    shift.planes,
  );
  assert(!plan.error, plan.error);
  assert(engine.clearance(shift, arrival.id, plan.actions).text);
  assert.equal(shift.events.at(-1)?.radio, 'crossHold');
  waitForHold('09L');
  assert(engine.command(shift, arrival.id, 'cross', '09C').error);
  assert(engine.command(shift, arrival.id, 'cross', '09L').text);
  while (!shift.finished && plane.phase === 'crossing')
    engine.step(shift, 0.05);
  assert.equal(plane.nextCrossingRunway, undefined);
  assert(!engine.available(plane).includes('cross'));
  assert(engine.command(shift, arrival.id, 'handoffGround').text);
  while (!shift.finished) engine.step(shift, 0.05);
  assert.equal(shift.moved, 1);
  assert.equal(shift.conflicts, 0);
});

test('a single hold admits the next departure only when free, including at tick zero', () => {
  for (const due of [0, 5]) {
    const lead = { ...sampleDefinition.traffic[1], due };
    const next = { ...lead, id: 'UAL 88' };
    const mission = defineScenario({
      ...sampleDefinition,
      traffic: [lead, next],
    });
    const tower = createSessions(register([mission]))(mission.id);
    const s = tower.fresh();
    tower.activate(s);
    while (s.t < due) tower.step(s, 0.05);
    assert.equal(s.planes[lead.id].phase, 'holding');
    assert.equal(s.planes[next.id], undefined);
    assert.deepEqual(s.queue, [[next.id, '09', due]]);
    tower.step(s, 0.05);
    assert(!s.separationFailure);
    assert(tower.command(s, lead.id, 'takeoff').text);
    while (!s.finished && !s.planes[next.id]) tower.step(s, 0.05);
    assert.equal(s.planes[next.id].phase, 'holding');
    assert.deepEqual(
      s.events.filter((e) => e.radio === 'departureCheckIn').map((e) => e.id),
      [lead.id, next.id],
    );
    assert(!s.separationFailure);
  }
});

test('traced queue capacity and taxi-in checks also apply before activation', () => {
  const lead = sampleDefinition.traffic[1];
  const scenario = defineScenario({
    ...sampleDefinition,
    airport: {
      ...sampleDefinition.airport,
      directions: {
        '09': {
          pavement: '09',
          taxiIn: true,
          routes: {
            entry: {
              queue: [
                [2790, 90],
                [2690, 90],
              ],
              feed: [[2910, 90]],
              line: [[2872, 0]],
            },
          },
        },
      },
    },
    traffic: [lead, { ...lead, id: 'UAL 88' }, { ...lead, id: 'UAL 99' }],
  });
  const tower = createSessions(register([scenario]))(scenario.id);
  const s = tower.fresh();
  tower.activate(s);
  assert.deepEqual(
    Object.values(s.planes).map((p) => p.departureSlot),
    [0, 1],
  );
  assert.deepEqual(s.queue, [['UAL 99', '09', 0]]);
  assert(!s.events.some((e) => e.radio === 'departureCheckIn'));
  while (!s.finished && s.planes[lead.id].phase === 'taxiIn')
    tower.step(s, 0.05);
  assert.equal(s.planes[lead.id].phase, 'holding');
  assert.equal(
    s.events.filter((e) => e.radio === 'departureCheckIn').length,
    1,
  );
  assert(!s.separationFailure);
});

test('coincident arrivals are rejected when authoring the scenario', () => {
  const first = sampleDefinition.traffic[0];
  for (const due of [0, 10]) {
    assert.throws(
      () =>
        defineScenario({
          ...sampleDefinition,
          traffic: [
            { ...first, due },
            { ...first, id: 'UAL 88', due },
          ],
        }),
      /Overlapping arrival UAL 88/,
    );
  }
});

test('departure frequency comes from the station and is optional in a handoff', () => {
  const tower = createSessions(register([sample]))(sample.id);
  const planes = tower.fresh().planes;
  const call = 'United 77 contact Lakeside Departure';
  assert.equal(tower.parse(call, planes).action, 'handoff');
  assert(tower.parse(call + ' 124.7', planes).error);
  const configured = defineScenario({
    ...sampleDefinition,
    airport: { ...sampleDefinition.airport, departureFrequency: '126.350' },
  });
  const local = createSessions(register([configured]))(configured.id);
  for (const frequency of ['126.35', 'one two six decimal three five zero'])
    assert.equal(local.parse(call + ' ' + frequency, planes).action, 'handoff');
  assert(local.parse(call + ' 126.3', planes).error);
});

test('opaque flight IDs route radio, commands and replay independently of callsign and paint', () => {
  const id = 'arrival-1';
  const flight = { ...sampleDefinition.traffic[0], id };
  assert.throws(
    () => defineScenario({ ...sampleDefinition, traffic: [flight] }),
    /callsign/,
  );
  for (const [callsign, spoken, wrong] of [
    ['N123AB', 'November one two three Alfa Bravo', 'N123AC'],
    ['C-FXYZ', 'Charlie Foxtrot X-ray Yankee Zulu', 'C-FXYY'],
    ['AIR LAKE 15', 'Air Lake fifteen', 'Air Lake 16'],
    ['ACA 743', 'Air Canada seven forty three', 'Air Canada 744'],
  ]) {
    const mission = defineScenario({
      ...sampleDefinition,
      traffic: [{ ...flight, callsign }],
    });
    const registry = register([mission]);
    const tower = createSessions(registry)(mission.id);
    const s = tower.fresh();
    tower.activate(s);
    const p = s.planes[id];
    assert.equal(p.callsign, callsign);
    assert.equal(p.stripIdent, callsign === 'ACA 743' ? 'ACA743' : callsign);
    assert.equal(p.appearance.livery, 'ual-b738');
    assert(s.events.some((e) => e.id === id && e.text.includes(spoken)));
    const request = {
      scenario: mission.id,
      station: 'tower',
      id,
      action: 'land',
      rwy: '09',
    };
    const approved = controllerCue(request, registry);
    assert(approved);
    const matches = compileReadbackValidation(
      approved.text,
      approved.readbackContext,
    );
    assert(matches(approved.text));
    assert(matches(approved.text.replace(spoken, callsign)));
    assert(!matches(approved.text.replace(spoken, wrong)));
    for (const address of [callsign, spoken]) {
      assert.equal(
        tower.parse(address + ' runway 09 cleared to land', s.planes).id,
        id,
      );
      assert.equal(tower.parse('cross runway 09 ' + address, s.planes).id, id);
      assert.equal(
        tower.parse(
          address + ' continue correction runway 09 cleared to land',
          s.planes,
        ).action,
        'land',
      );
    }
    assert(tower.parse(wrong + ' runway 09 cleared to land', s.planes).error);
    assert(
      tower.parse(approved.text, {
        ...s.planes,
        duplicate: { ...p, id: 'duplicate' },
      }).error,
    );
    const before = structuredClone(s);
    assert.equal(tower.previewReadback(s, approved.text)?.id, id);
    assert.deepEqual(s, before);
    assert(tower.transmit(s, approved.text).text);
    assert.deepEqual(p.motion, before.planes[id].motion);
    assert.equal(s.recording.commands[0].id, id);
    tower.step(s, 0.05);
    assert.deepEqual(replayShift(tower, s.recording), s);
  }
});

test('Ground transfer and crossing eligibility do not depend on how a callsign was supplied', () => {
  const tower = createSessions(register([sample]))(sample.id);
  const id = 'UAL 1243';
  for (const callsign of [undefined, id]) {
    const p: import('../types.ts').Aircraft = {
      ...tower.fresh().planes[id],
      phase: 'taxi',
      controller: 'ground',
      groundHandoff: true,
      callsign,
    };
    const planes = { [id]: p };
    const text = 'United 1243 cross runway 09';
    for (const command of [
      text,
      'United 1243 continue',
      'United 1243 hold short runway 09 correction cross runway 09',
    ]) {
      assert(tower.parse(command, planes).error);
      assert.equal(tower.addressedPilot(command, planes), undefined);
    }
    assert.equal(tower.pilotSituation(p), null);
    Object.assign(p, {
      phase: 'holdingCross',
      nextCrossingRunway: '09',
      crossingRequest: '09',
    });
    assert.equal(tower.addressedPilot(text, planes), id);
    assert.equal(tower.parse(text, planes).id, id);
    assert(tower.pilotSituation(p));
  }
});
