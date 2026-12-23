import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../../session/registry.ts';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { createGroundSpacing } from '../ground/spacing.ts';
import { departurePaths } from '../ground/departure-paths.ts';
import { createRunwayExits } from '../runway-operations/exits.ts';
import { aircraftSnapshot } from '../movement/snapshot.ts';
import type { Shift } from '../types.ts';

const tower = session('sfoSchedule@0+1440');
const runway = '01L';
const dt = 0.05;
const deadline = 480;

function departurePair(first: string, second: string, delay: number) {
  const shift = tower.fresh();
  const schedule = [first, second].map((flight, i) => {
    const matches = shift.schedule.filter(
      (strip) =>
        strip.flight === flight && !strip.arrival && strip.rwy === runway,
    );
    assert.equal(
      matches.length,
      1,
      `Expected one ${runway} departure for ${flight}`,
    );
    return { ...matches[0], due: i * delay };
  });
  shift.planes = {};
  shift.schedule = schedule;
  shift.queue = schedule.map(({ id, due }) => [id, runway, due]);
  shift.total = schedule.length;
  return shift;
}

function reachRunwayHolds(initial: Shift, reversePlanes: boolean) {
  const shift = structuredClone(initial);
  const atHold = new Map<string, { time: number; x: number; z: number }>();
  let bothAdmitted = false;
  let bothTaxiing = false;
  while (atHold.size < shift.total && shift.t < deadline && !shift.finished) {
    tower.step(shift, dt);
    const planes = Object.entries(shift.planes);
    if (planes.length === shift.total) {
      if (!bothAdmitted && reversePlanes)
        shift.planes = Object.fromEntries(planes.toReversed());
      bothAdmitted = true;
      bothTaxiing ||= planes.every(([, plane]) => plane.phase === 'taxiIn');
    }
    for (const [id, { phase, x, z }] of planes) {
      if (phase !== 'holding') continue;
      atHold.set(id, { time: shift.t, x, z });
      // Clear the runway queue so it does not affect the taxiway merge.
      delete shift.planes[id];
    }
  }

  assert.equal(shift.conflicts, 0);
  assert.equal(bothTaxiing, true, 'Both aircraft should taxi concurrently');
  assert.deepEqual(
    [...atHold.keys()].sort(),
    shift.schedule.map(({ id }) => id).sort(),
    JSON.stringify(
      Object.values(shift.planes).map(({ flight, phase, groundSpeed }) => ({
        flight,
        phase,
        groundSpeed,
      })),
    ),
  );
  return atHold;
}

for (const second of ['DAL1598', 'SWA4521']) {
  for (const delay of [0, 20]) {
    test(`SFO ${runway} merge clears AMX665 and ${second} with ${delay}s between admissions`, () => {
      const initial = departurePair('AMX665', second, delay);
      assert.deepEqual(
        reachRunwayHolds(initial, true),
        reachRunwayHolds(initial, false),
      );
    });
  }
}

test('SFO Taxiway T arrival awaiting a taxi clearance protects the Taxiway D crossing exit', () => {
  const bank = session('sfoSchedule@630+30');
  const mission = bank.mission;
  const geometry = createAirportGeometry(mission.airport);
  const exits = createRunwayExits(
    geometry,
    Object.keys(mission.airport.directions),
  );
  const spacing = createGroundSpacing(
    geometry,
    departurePaths(mission, geometry),
    exits.usedExit,
  );
  const shift = bank.fresh('combined');
  shift.planes = {};
  const arrivals = ['SWA4542', 'UAL1257'].map((flight) => {
    const strip = shift.schedule.find(
      (p) => p.flight === flight && p.rwy === '28R',
    );
    assert.ok(strip);
    return strip;
  });
  shift.queue = arrivals.map(({ id }) => [id, '28R', 0]);
  bank.step(shift, dt);
  const [preceding, holding] = arrivals.map(({ id }) => shift.planes[id]);
  preceding.exitName = 'T';
  preceding.phase = 'vacated';
  preceding.arrivalCrossingIndex = 1;
  const r = geometry.lane('28R');
  [preceding.x, preceding.z] = geometry.localToWorld(
    r,
    exits.usedExit(preceding)!.crossings[0].points.at(-1)!,
  );
  preceding.y = preceding.motion.y = 0;
  holding.exitName = 'D';
  holding.phase = 'holdingCross';
  holding.nextCrossingRunway = '28L';
  [holding.x, holding.z] = geometry.localToWorld(
    r,
    exits.usedExit(holding)!.exit.at(-1)!,
  );
  holding.y = holding.motion.y = 0;

  const gap = () =>
    spacing.clearOfApronTraffic(
      holding,
      [preceding, holding].map(aircraftSnapshot),
    );
  assert.equal(
    gap(),
    false,
    'The first aircraft just vacated and has no active taxi route yet',
  );
  preceding.phase = 'taxi';
  preceding.controller = 'ground';
  preceding.groundRequest = 'taxi';
  assert.equal(
    gap(),
    false,
    'The first aircraft is still awaiting a Ground taxi clearance',
  );
  preceding.phase = 'parked';
  assert.equal(gap(), true);
});
