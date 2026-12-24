import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pendingStripMark,
  stripClearanceRunway,
  stripDepartureEntry,
} from '../flight-strip.ts';
import { hasFlightStrip, stripGroups } from '../flight-board.ts';

test('manual positions retain actionable surface flights after a Ground handoff', () => {
  const taxi = {
    id: 'inbound',
    arrival: true,
    phase: 'taxi',
    controller: 'ground',
    groundHandoff: true,
  } as const;
  assert.equal(hasFlightStrip(taxi), false);
  assert.equal(hasFlightStrip(taxi, 'ground'), true);
  assert.equal(hasFlightStrip(taxi, 'combined'), true);
  assert.equal(hasFlightStrip({ ...taxi, phase: 'parked' }, 'ground'), false);
  assert.equal(hasFlightStrip({ ...taxi, phase: 'parked' }, 'combined'), false);

  const waiting = {
    ...taxi,
    phase: 'holdingCross',
    nextCrossingRunway: '26',
  } as const;
  assert.equal(hasFlightStrip(waiting), true);
  assert.equal(hasFlightStrip(waiting, 'ground'), true);
  assert.equal(
    hasFlightStrip({ ...waiting, controller: 'tower' }, 'ground'),
    false,
  );
  assert.equal(
    hasFlightStrip({ ...waiting, controller: 'tower' }, 'combined'),
    true,
  );
});

test('Ground keeps Ramp departures available and filters out Tower traffic', () => {
  const outbound = { id: 'outbound' };
  assert.equal(hasFlightStrip(outbound, 'ground'), true);
  assert.equal(
    hasFlightStrip(
      { ...outbound, phase: 'gate', controller: 'ramp' },
      'ground',
    ),
    true,
  );
  assert.equal(
    hasFlightStrip(
      { ...outbound, phase: 'holding', controller: 'tower' },
      'ground',
    ),
    false,
  );
  assert.equal(
    hasFlightStrip(
      { ...outbound, phase: 'holding', controller: 'tower' },
      'combined',
    ),
    true,
  );
  assert.equal(
    hasFlightStrip({ id: 'arrival', arrival: true }, 'ground'),
    false,
  );
});

test('strips distinguish a departure crossing from its assigned runway and keep the current crossing ahead of the next one', () => {
  const p = {
    id: 'out',
    rwy: '27',
    phase: 'holdingCross',
    holdShortRunway: '14',
    departureEntry: 'A2',
  } as const;
  assert.equal(stripClearanceRunway(p), '14');
  assert.equal(stripDepartureEntry(p), 'A2');
  assert.equal(stripDepartureEntry({ ...p, groundRequest: 'taxi' }), undefined);
  assert.equal(
    stripClearanceRunway(
      { ...p, phase: 'crossing', nextCrossingRunway: '15' },
      { crossingRunway: '14' },
    ),
    '14',
  );
  assert.equal(
    stripClearanceRunway({
      ...p,
      phase: 'holding',
      holdShortRunway: undefined,
    }),
    '27',
  );
  assert.equal(
    stripClearanceRunway({
      id: 'in',
      arrival: true,
      phase: 'holdingCross',
      rwy: '27',
      nextCrossingRunway: '09',
    }),
    '09',
  );
});

test('the board groups scheduled flights separately by opaque id and keeps rolling order', () => {
  const callsign = 'United 12';
  const live = {
    id: 'live_[12]',
    arrival: true,
    callsign,
    phase: 'final',
  } as const;
  const first = {
    id: 'constructor',
    arrival: true,
    callsign,
    scheduledOrder: 1,
  };
  const second = { id: 'later', arrival: true, scheduledOrder: 2 };
  const third = { id: 'third', arrival: true, scheduledOrder: 3 };
  const fourth = { id: 'fourth', arrival: true, scheduledOrder: 4 };
  const dep = { id: 'dep', scheduledOrder: 1 };
  const departed = { id: 'spent', phase: 'departed' } as const;
  const [arrivals, departures] = stripGroups({
    rollingBoard: true,
    schedule: [fourth, third, live, second, first, dep, departed],
    planes: { [live.id]: live, [departed.id]: departed },
  });
  assert.deepEqual(arrivals.active, [live]);
  assert.deepEqual(arrivals.upcoming, [first, second, third]);
  assert.deepEqual(departures.active, []);
  assert.deepEqual(departures.upcoming, [dep]);
});

test('strip marks follow actual outstanding Tower clearances and handoffs', () => {
  const inbound = {
    controller: 'tower',
    arrival: true,
    phase: 'final',
  } as const;
  assert.equal(pendingStripMark(inbound), 'Landing clearance pending');
  assert.equal(pendingStripMark({ ...inbound, clear: 'land' }), undefined);
  const vacated = { ...inbound, phase: 'vacated' } as const;
  assert.equal(pendingStripMark(vacated), 'Ground handoff pending');
  assert.equal(
    pendingStripMark({ ...vacated, nextCrossingRunway: '26' }),
    undefined,
  );
  assert.equal(
    pendingStripMark({
      ...vacated,
      surfacePlan: [{ action: 'handoffGround' }],
    }),
    undefined,
  );
  assert.equal(
    pendingStripMark({ ...vacated, controller: 'ground' }),
    undefined,
  );
  const airborne = { controller: 'tower', phase: 'airborne' } as const;
  assert.equal(pendingStripMark(airborne), 'Departure handoff pending');
  assert.equal(
    pendingStripMark({ ...airborne, controller: 'departure' }),
    undefined,
  );
});
