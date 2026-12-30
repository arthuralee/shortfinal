import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import {
  scenario,
  valleyDepartureEntries,
  valleyExpansion,
} from '../../../certification/fixtures/valley.ts';
import { replayShift } from '../../replay/recording.ts';
import { createSimulatedTower } from '../../runway-operations/simulated-tower.ts';
import { createTower } from '../../tower.ts';

test('simulated Ground gives Tower advance notice of a crossing but stops at the hold line', () => {
  const tower = createTower(valleyExpansion);
  const shift = tower.fresh();
  const p = shift.planes['valley-arrival'];
  tower.activate(shift);
  assert.ok(tower.command(shift, p.id, 'land').text);
  while (!shift.finished && p.phase !== 'vacated') tower.step(shift, 0.25);
  assert.ok(tower.command(shift, p.id, 'handoffGround').text);

  const coordination = () =>
    shift.events.filter(({ text }) => text.startsWith('Ground coordination'));
  while (!shift.finished && !coordination().length) tower.step(shift, 0.25);
  assert.equal(coordination().length, 1);
  assert.match(coordination()[0].text, /runway 26 crossing/);
  assert.equal(coordination()[0].frequency, 'tower');
  assert.equal<string>(p.controller, 'ground');
  assert.equal(p.crossingRequest, undefined);
  assert.ok(tower.command(shift, p.id, 'cross', '26').error);

  while (!shift.finished && p.controller !== 'tower') tower.step(shift, 0.25);
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.crossingRequest, '26');
  assert.equal(tower.occupied(shift, '26'), false);
  for (let i = 0; i < 10; i++) tower.step(shift, 0.25);
  assert.equal(coordination().length, 1);
  assert.equal(p.phase, 'holdingCross');
  assert.ok(tower.command(shift, p.id, 'cross', '26').text);
  assert.equal(tower.occupied(shift, '26'), true);
  assert.equal(shift.recording.commands.length, 3);
  assert.deepEqual(replayShift(tower, shift.recording).planes, shift.planes);
});

test('simulated Tower sequences different entries by arrival at the hold and skips unchecked aircraft', () => {
  const mission = scenario(
    valleyDepartureEntries(),
    ['early', 'late', 'checks'].map((id, i) => ({
      id,
      callsign: 'UAL ' + (55 + i),
      rwy: '27',
      due: 0,
      type: 'AT72',
      color: '#fff',
    })),
  );
  const tower = createTower(mission);
  const aircraft = Object.values(tower.fresh().planes)[0];
  const early = {
    ...aircraft,
    id: 'early',
    phase: 'holding' as const,
    due: 20,
    departureEntry: 'N2',
    departureHoldAt: 30,
    controller: 'tower' as const,
  };
  const late = {
    ...early,
    id: 'late',
    due: 0,
    departureEntry: 'Z',
    departureHoldAt: 50,
  };
  const checks = {
    ...early,
    id: 'checks',
    due: 0,
    departureHoldAt: 25,
    readyAt: 100,
  };
  for (const planes of [
    [early, late, checks],
    [checks, late, early],
  ]) {
    const offered: string[] = [];
    const coordinate = createSimulatedTower(
      mission,
      createAirportGeometry(mission.airport),
      (runway) => runway === '27',
      () => false,
      () => true,
      (_, id, intent) => {
        assert.deepEqual(intent, { action: 'takeoff', runway: '27' });
        offered.push(id);
        return { text: 'Accepted.' };
      },
    );
    coordinate(tower.fresh('ground'), planes);
    assert.deepEqual(offered, ['early']);
    offered.length = 0;
    coordinate(tower.fresh('ground'), [late, checks]);
    assert.deepEqual(offered, ['late']);
  }
});
