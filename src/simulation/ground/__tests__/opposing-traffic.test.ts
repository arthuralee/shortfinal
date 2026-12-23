import assert from 'node:assert/strict';
import { test } from 'node:test';
import { practice } from '../../../airports/sfo/scenarios/practice.scenario.ts';
import { practiceFlights } from '../../../airports/sfo/scenarios/practice-traffic.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { createTower } from '../../tower.ts';
import { replayShift } from '../../replay/recording.ts';

function encounter(runway: string, departureAt: number, reverse: boolean) {
  const tower = createTower(
    defineScenario({
      ...practice,
      active: Object.keys(practice.airport.directions),
      duration: 700,
      traffic: [
        { ...practiceFlights[0], rwy: runway, arrivalStand: 'concourse-g' },
        {
          id: 'UNITED 2409',
          type: 'B739',
          rwy: '01L',
          departureStand: 'concourse-f-long',
          color: '#fff',
          due: 0,
        },
      ],
    }),
  );
  const shift = tower.fresh('combined');
  tower.activate(shift);
  if (reverse)
    shift.planes = Object.fromEntries(
      Object.entries(shift.planes).toReversed(),
    );
  const arrival = shift.planes['SINGAPORE 32'];
  const departure = shift.planes['UNITED 2409'];
  const blocked = new Set<string>();
  assert.ok(tower.execute(shift, arrival.id, { action: 'land', runway }).text);
  while (
    !shift.finished &&
    (arrival.phase !== 'parked' || departure.phase !== 'holding')
  ) {
    tower.step(shift, 0.5);
    if (arrival.phase === 'holdingCross' && arrival.controller === 'tower') {
      const result = tower.execute(shift, arrival.id, {
        actions: [
          { action: 'cross', runway: '28L' },
          { action: 'handoffGround' },
        ],
      });
      if (result.error) {
        assert.match(result.error, /opposing taxi traffic/);
        blocked.add('cross');
        assert.equal(arrival.phase, 'holdingCross');
      }
    }
    if (
      arrival.phase === 'vacated' &&
      !arrival.nextCrossingRunway &&
      arrival.controller === 'tower'
    )
      assert.ok(
        tower.execute(shift, arrival.id, {
          actions: [{ action: 'handoffGround' }],
        }).text,
      );
    if (arrival.groundRequest === 'taxi')
      assert.ok(tower.execute(shift, arrival.id, { action: 'taxi' }).text);
    if (departure.groundRequest === 'taxi' && shift.t >= departureAt) {
      const result = tower.execute(shift, departure.id, {
        action: 'taxi',
        destination: 'B',
      });
      if (result.error) {
        assert.match(result.error, /opposing taxi traffic/);
        blocked.add('taxi');
        assert.equal(departure.taxiRoute, undefined);
        assert.equal(departure.groundRequest, 'taxi');
      }
    }
  }
  assert.equal(arrival.phase, 'parked');
  assert.equal(departure.phase, 'holding');
  assert.equal(shift.conflicts, 0);
  assert.equal(shift.recording.commands.length, 4);
  assert.deepEqual(replayShift(tower, shift.recording).planes, shift.planes);
  return { blocked: [...blocked], commands: shift.recording.commands };
}

for (const [runway, departureAt, blocked] of [
  ['28R', 100, ['cross']],
  ['28R', 140, ['taxi']],
  ['28L', 70, []],
  ['28L', 105, ['taxi']],
] as const) {
  test(
    'Bravo stays clear for opposing ' +
      runway +
      ' traffic with departure clearance at ' +
      departureAt +
      's',
    () => {
      const forward = encounter(runway, departureAt, false);
      assert.deepEqual(forward.blocked, blocked);
      assert.deepEqual(encounter(runway, departureAt, true), forward);
    },
  );
}
