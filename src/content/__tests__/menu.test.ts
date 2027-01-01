import { test } from 'node:test';
import assert from 'node:assert/strict';
import entries from '#content/menu';
import { missions } from '../../scenarios/missions.ts';
import {
  resolveScenario,
  scheduleWindowId,
  MINUTES_PER_DAY,
} from '../../scenarios/scenario.ts';
import { windowPreview } from '../menu.ts';
import { loadShift } from '../../session/load-shift.ts';

test('menu timing, serialized shifts and eager certification agree for each scenario', async () => {
  assert.deepEqual(
    entries.map((entry) => entry.id),
    [...missions.keys()],
  );
  for (const entry of entries) {
    assert.doesNotMatch(
      JSON.stringify(entry),
      /"(?:fleet|directions|pavements|appearance|callsign|traffic|arrivalGate|arrivalStand|departureGate|departureStand)"/,
    );
    const config = JSON.parse(JSON.stringify(await entry.load()));
    const timing = await entry.timing?.();
    if (timing) {
      const live = loadShift(config, { start: 1439 }).mission;
      const expected = resolveScenario(missions, entry.id + '@live1439');
      assert.deepEqual(live.seeds, expected.seeds);
      assert.deepEqual(live.firstDays, expected.firstDays);
      assert.deepEqual(live.assignments, expected.assignments);
    }
    for (const assignment of timing?.assignments ?? []) {
      const loaded = loadShift(config, { assignment: assignment.id });
      const expected = resolveScenario(
        missions,
        entry.id + '@shift-' + assignment.id,
      );
      assert.deepEqual(loaded.mission.seeds, expected.seeds);
      assert.deepEqual(loaded.mission.assignment, assignment);
      assert.equal(loaded.fresh('ground', 42).recording.seed, assignment.seed);
    }
    const windows = timing
      ? [
          ...timing.presets,
          { start: 0, minutes: MINUTES_PER_DAY },
          { start: 10, minutes: 19 },
        ]
      : [undefined];
    for (const window of windows) {
      const id = window
        ? scheduleWindowId(entry.id, window.start, window.minutes)
        : entry.id;
      const expected = resolveScenario(missions, id);
      const loaded = loadShift(config, window).mission;
      for (const [runway, direction] of Object.entries(
        expected.airport.directions,
      ))
        assert.equal(
          loaded.airport.directions[runway].visualApproach,
          direction.visualApproach,
        );
      assert.equal(loaded.id, id);
      assert.deepEqual(loaded.weatherReports, expected.weatherReports);
      assert.equal(entry.fixedWeather, !!expected.weatherReports);
      assert.ok(!('weatherReports' in entry));
      assert.equal(loaded.parkingGrace, expected.parkingGrace);
      assert.deepEqual(loaded.seeds, expected.seeds);
      assert.equal(
        loaded.airport.arrivalTaxiTarget,
        expected.airport.arrivalTaxiTarget,
      );
      assert.deepEqual(loaded.assignments, expected.assignments);
      assert.deepEqual(
        loaded.runwayIntersections,
        expected.runwayIntersections,
      );
      assert.deepEqual(loaded.groundRoutes, expected.groundRoutes);
      assert.deepEqual(
        loaded.airport.ground?.arrivals,
        expected.airport.ground?.arrivals,
      );
      assert.deepEqual(
        JSON.parse(JSON.stringify(loaded.fleet)),
        JSON.parse(JSON.stringify(expected.fleet)),
      );
      if (window) {
        const info = windowPreview(timing, window.start, window.minutes);
        assert.equal(info.brief, expected.brief);
        assert.equal(
          info.first,
          expected.seeds.find(([id]) => expected.fleet[id].arrival)?.[2],
        );
      }
    }
  }
});
