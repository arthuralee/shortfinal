import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airports } from '../../airports/catalog.ts';
import { missions } from '../../scenarios/missions.ts';
import { createTower } from '../../simulation/tower.ts';
import { performanceFor } from '../../aircraft/performance.ts';
import { certifyAirport, certifyContent, certifyMission } from '../content.ts';
import { lakeExpansion } from '../fixtures/lake.ts';
import {
  airport,
  scenario,
  valleyExpansion,
  valleyFlights,
  valleyRecorded,
} from '../fixtures/valley.ts';

test('discovered airports, aircraft and all authored traffic meet the content contracts', () => {
  certifyContent();
});

test('fictional expansion airports exercise the same contracts outside the catalog', () => {
  for (const mission of [lakeExpansion, valleyExpansion, valleyRecorded]) {
    assert(!missions.has(mission.id));
    assert(!airports.has(mission.airport.code));
    certifyAirport(mission.airport);
    certifyMission(mission);
  }
});

test('a generated fallback crossing hold meets the same contract as a traced hold', () => {
  const field = airport();
  field.directions['27'].cross = '26';
  certifyAirport(field);
});

test('certification rejects an arrival hold within an intersecting runway’s protection', () => {
  const field = structuredClone(valleyExpansion.airport);
  field.pavements.perpendicular = { start: [435, -250], end: [435, 165] };
  assert.throws(
    () => certifyAirport(field),
    /27 exit Z7 crossing 26 enters a protected runway/,
  );
});

test('a named visual on a runway cannot insert a second radio clause', () => {
  const airport = structuredClone(lakeExpansion.airport);
  airport.directions['09'].visualApproach = 'Lake, cleared to land';
  assert.throws(() => certifyAirport(airport), /invalid visual approach name/);
});

test('the expansion scenarios retain actual aircraft types with a substitute mesh', () => {
  const tower = createTower(lakeExpansion);
  const shift = tower.fresh();
  while (!shift.planes['UAL 77'] && !shift.finished) tower.step(shift, 0.05);
  const departure = shift.planes['UAL 77'];
  assert.equal(departure.appearance.equipment, 'a359');
  assert.equal(departure.motion.perf, performanceFor('A35K'));
  assert(departure.motion.perf.length > performanceFor('A359').length);
});

test('repeated callsigns are ambiguous until only one matching aircraft can be addressed', () => {
  const tower = createTower(
    scenario(
      valleyExpansion.airport,
      valleyFlights.map((flight) => ({ ...flight, due: 0 })),
    ),
  );
  const shift = tower.fresh();
  const command = 'United 55, runway two seven, cleared to land';
  assert.match(
    tower.parse(command, shift.planes).error,
    /more than one callsign/i,
  );
  const arrival = { 'valley-arrival': shift.planes['valley-arrival'] };
  assert.equal(tower.parse(command, arrival).id, 'valley-arrival');
  assert.deepEqual(
    tower.parse(
      'United 55, exit at Zulu seven, cross runway two six, hold short of runway two five',
      arrival,
    ).actions,
    [
      { action: 'exit', exit: 'Z7' },
      { action: 'cross', runway: '26' },
      { action: 'hold', runway: '25' },
    ],
  );
});

test('certification rejects a type without explicit performance data', () => {
  const mission = {
    ...lakeExpansion,
    fleet: {
      ...lakeExpansion.fleet,
      'UAL 1243': { ...lakeExpansion.fleet['UAL 1243'], type: 'UNKNOWN' },
    },
  };
  assert.throws(
    () => certifyMission(mission),
    /UNKNOWN: missing or invalid aircraft performance/,
  );
});

test('certification rejects a real type that cannot reach an exit on a short runway', () => {
  const mission = {
    ...valleyExpansion,
    fleet: {
      ...valleyExpansion.fleet,
      'valley-arrival': {
        ...valleyExpansion.fleet['valley-arrival'],
        type: 'B738',
      },
    },
  };
  assert.throws(
    () => certifyMission(mission),
    /B738 runway 27.*did not reach a usable runway exit/,
  );
});

test('certification includes recorded movements outside the default window', () => {
  const schedule = valleyRecorded.recordedSchedule;
  const departure = schedule.flights.find((flight) => !flight.arrival);
  assert(!valleyRecorded.assignments.has(departure.id));
  const mission = {
    ...valleyRecorded,
    recordedSchedule: {
      ...schedule,
      flights: schedule.flights.map((flight) =>
        flight === departure ? { ...flight, type: 'UNKNOWN' } : flight,
      ),
    },
  };
  assert.throws(
    () => certifyMission(mission),
    /UNKNOWN: missing or invalid aircraft performance/,
  );
});

test('weather observations must cover opening and follow the local shift clock', () => {
  const at = lakeExpansion.start;
  const report = {
    at,
    windDirection: 90,
    windSpeed: 8,
    gust: 12,
    cloud: 0.8,
    ceiling: 1000,
    visibilitySM: 4,
    rain: 0.3,
  };
  certifyMission({ ...lakeExpansion, weatherReports: [report] });
  for (const weatherReports of [
    [],
    [{ ...report, at: at + 1 }],
    [report, report],
    [{ ...report, gust: 6 }],
    [{ ...report, visibilitySM: 0 }],
  ])
    assert.throws(
      () => certifyMission({ ...lakeExpansion, weatherReports }),
      /weather/,
    );
});

test('a valid full day cannot hide a flight that spawns outside its own minute window', () => {
  const schedule = valleyRecorded.recordedSchedule;
  const mission = {
    ...valleyRecorded,
    recordedSchedule: {
      ...schedule,
      flights: schedule.flights.map((flight) =>
        flight.arrival ? flight : { ...flight, due: flight.second + 600 },
      ),
    },
  };
  assert.throws(() => certifyMission(mission), /valley-departure/);
});
