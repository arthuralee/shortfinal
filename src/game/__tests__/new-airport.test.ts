import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defineScenario, register, type Scenario } from '../scenario.ts';
import { createSessions } from '../session.ts';
import { controllerCue } from '../../radio/controller-radio.ts';
import { pilotCue } from '../../radio/pilot-radio.ts';
import { missions } from '../missions.ts';

// No entry in the public catalogue. Use a different station, single runway,
// orientation, length, departure sector and assignment for a familiar callsign.
const sampleDefinition = {
  id: 'lake',
  title: 'Lake',
  brief: '',
  intro: 'Lake Tower',
  guide: '',
  date: '2026-01-01',
  boardDate: 'JAN 1',
  airport: {
    code: 'LKE',
    city: 'Lake',
    name: 'Lake Field',
    frequency: '120.300',
    departure: 'Lakeside Departure',
    pavements: { '09': { start: [3000, 80], end: [0, 80] } },
    directions: { '09': { pavement: '09', axis: '09' } },
    taxi: {
      hold: 90,
      queue: 160,
      entry: [
        [0, 40],
        [-15, 10],
        [-38, 0],
      ],
      turnoff: [
        [-30, 20],
        [-50, 80],
      ],
      apron: [[-115, 105]],
    },
    layout: {
      threshold: 200,
      entry: 90,
      exit: 1300,
      lateExit: 1800,
      clear: 55,
    },
    view: { x: 20, height: 45, z: 250, pan: 0, mobilePan: 0, zoom: 1 },
  },
  active: ['09'],
  start: 0,
  duration: 300,
  approach: 60,
  checkIn: 5000,
  shortFinal: 1800,
  bounds: { xMin: -5500, xMax: 3400, zMin: -900, zMax: 900 },
  traffic: [
    {
      id: 'UAL 1243',
      rwy: '09',
      due: 0,
      arrival: true,
      type: 'B738',
      color: '#fff',
      appearance: { equipment: 'b738-scimitar', livery: 'ual-b738' },
    },
    {
      id: 'UAL 77',
      rwy: '09',
      due: 0,
      type: 'A359',
      color: '#fff',
      appearance: { equipment: 'a359' },
    },
  ],
} satisfies Scenario;
const sample = defineScenario(sampleDefinition);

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
        segments: {
          push: [
            [300, -250],
            [220, -250],
          ],
          apron: [
            [220, -250],
            [190, -200],
            [130, -100],
          ],
        },
        stands: {
          A1: { pushback: 'push', departures: { '09': [['apron']] } },
        },
      },
    },
    traffic: [departure, { ...departure, id: 'UAL 88' }],
  });
  const tower = createSessions(register([scenario]))(scenario.id);
  const shift = tower.fresh();
  const lead = shift.planes[departure.id];
  assert.equal(lead.phase, 'gate');
  assert.deepEqual([lead.x, lead.z], [300, -250]);
  assert.equal(shift.planes['UAL 88'], undefined);
  tower.activate(shift);
  assert(!shift.events.some((event) => event.radio === 'departureCheckIn'));
  while (!shift.finished && lead.phase !== 'holding') tower.step(shift, 0.05);
  assert.equal(lead.phase, 'holding');
  assert.equal(lead.controller, 'tower');
  assert.deepEqual([lead.x, lead.z], [90, -10]);
  assert.equal(shift.planes['UAL 88'].controller, 'ground');
  assert.match(
    shift.events.find((event) => event.radio === 'departureCheckIn').text,
    /Lake Tower.*holding short.*zero nine/,
  );
  assert(tower.command(shift, lead.id, 'takeoff').text);
});
