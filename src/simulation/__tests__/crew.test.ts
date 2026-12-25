import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../tower.ts';
import { replayShift } from '../replay/recording.ts';

const [arrival, departure] = sampleDefinition.traffic;

function fly(seed: number, inbound: boolean) {
  const flight = inbound ? arrival : departure;
  const tower = createTower(
    defineScenario({ ...sampleDefinition, traffic: [flight] }),
  );
  const shift = tower.fresh('tower', seed);
  const p = shift.planes[flight.id];
  tower.activate(shift);
  const until = (phase: string) => {
    while (!shift.finished && p.phase !== phase) tower.step(shift, 0.05);
    assert.equal(p.phase, phase);
    return shift.t;
  };
  const text = inbound
    ? 'United 1243 runway zero nine cleared to land'
    : 'United 77 runway zero nine cleared for takeoff';
  assert.ok(tower.transmit(shift, text).text);
  const roll = until('rolling');
  if (!inbound) {
    assert.ok(p.thrustAt! >= roll + 0.5 && p.thrustAt! <= roll + 2);
    assert.ok(p.motion.spd > 0 && p.motion.spd <= p.motion.perf.taxi);
    const { x, spd } = p.motion;
    tower.step(shift, 0.5);
    assert.equal(p.motion.spd, spd);
    assert.ok(Math.abs(p.motion.x - (x - spd * 0.5)) < 1e-6);
  }
  const end = until(inbound ? 'vacated' : 'airborne');
  assert.deepEqual(
    replayShift(tower, JSON.parse(JSON.stringify(shift.recording))).planes,
    shift.planes,
  );
  return { roll, end };
}

test('different crews vary time on the runway while recorded shifts reproduce movement', () => {
  const departures = [1, 2, 3, 4].map((seed) => fly(seed, false));
  assert.ok(new Set(departures.map((d) => d.roll)).size > 1);
  assert.ok(new Set(departures.map((d) => d.end)).size > 1);
  const arrivals = [1, 2, 3, 4].map((seed) => fly(seed, true));
  assert.equal(new Set(arrivals.map((d) => d.roll)).size, 1);
  assert.ok(new Set(arrivals.map((d) => d.end)).size > 1);
});
