import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pendingStripMark, stripRunway } from '../flight-strip.ts';
import { hasFlightStrip } from '../flight-board.ts';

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
  } as const;
  assert.equal(stripRunway(p), '14');
  assert.equal(
    stripRunway(
      { ...p, phase: 'crossing', nextCrossingRunway: '15' },
      { crossingRunway: '14' },
    ),
    '14',
  );
  assert.equal(stripRunway({ ...p, phase: 'holding' }), '27');
  assert.equal(
    stripRunway({
      id: 'in',
      arrival: true,
      phase: 'holdingCross',
      rwy: '27',
      nextCrossingRunway: '09',
    }),
    '09',
  );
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
