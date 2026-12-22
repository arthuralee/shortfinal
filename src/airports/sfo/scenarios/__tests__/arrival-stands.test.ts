import assert from 'node:assert/strict';
import { test } from 'node:test';
import fullDay from '../full-day.scenario.ts';
import { practiceFlights } from '../practice-traffic.ts';

const arrivals = fullDay.recordedSchedule!.flights.filter(
  (flight) => flight.arrival,
);

test('every SFO arrival has a representative stand without assigning arrival stands to departures', () => {
  assert.equal(arrivals.length, 535);
  const stands = fullDay.airport.ground!.stands;
  for (const flight of [
    ...arrivals,
    ...practiceFlights.filter((flight) => flight.arrival),
  ]) {
    assert.match(flight.arrivalStand ?? '', /^concourse-/);
    assert(Object.hasOwn(stands, flight.arrivalStand!));
  }
  assert(
    fullDay
      .recordedSchedule!.flights.filter((flight) => !flight.arrival)
      .every((flight) => !flight.arrivalStand && !flight.arrivalGate),
  );
  assert(practiceFlights.every((flight) => !flight.arrivalGate));
});

test('recorded arrivals with the same callsign keep their own gates and stands', () => {
  const repeated = arrivals.filter((flight) => flight.callsign === 'ASA 788');
  assert.deepEqual(
    repeated.map(({ arrivalGate, arrivalStand }) => [
      arrivalGate,
      arrivalStand,
    ]),
    [
      [{ match: 'flight-number', gate: 'C1' }, 'concourse-c'],
      [{ match: 'flight-number', gate: 'B8' }, 'concourse-b-north'],
    ],
  );
});

test('inferred and unmatched arrivals keep the source match method on their strips', () => {
  const klm = arrivals.find((flight) => flight.callsign === 'KLM 373');
  assert(klm);
  assert.deepEqual(klm.arrivalGate, {
    match: 'carrier-time-inferred',
    gate: 'A2',
  });
  assert.equal(klm.arrivalStand, 'concourse-a');
  const united = arrivals.find((flight) => flight.callsign === 'UAL 858');
  assert(united);
  assert.deepEqual(united.arrivalGate, { match: 'unmatched' });
  assert.equal(united.arrivalStand, 'concourse-g');
});
