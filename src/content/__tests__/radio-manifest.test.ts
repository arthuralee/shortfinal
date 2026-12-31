import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missions } from '../../scenarios/missions.ts';
import { radioManifests } from '../radio-manifest.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import {
  resolveScenario,
  scheduleWindowId,
  MINUTES_PER_DAY,
} from '../../scenarios/scenario.ts';
import { towerVocabulary } from '../../server/providers/openai/transcription.ts';

test('compact radio records preserve authorized operations, crossings and vocabulary across windows', () => {
  const data = radioManifests(missions);
  const registry = radioRegistry(data);
  for (const [base, record] of data) {
    assert.doesNotMatch(
      record,
      /"(?:weatherReports|appearance|pavements|taxi|groundRoutes|departureGate|departureStand|arrivalGate|arrivalStand|equipment)"/,
    );
    const schedule = missions.get(base).recordedSchedule;
    const ids = [base];
    for (const a of schedule?.assignments ?? [])
      ids.push(base + '@shift-' + a.id);
    if (schedule) ids.push(base + '@live1439');
    if (schedule)
      for (const { start, minutes } of [
        ...schedule.presets,
        { start: 0, minutes: MINUTES_PER_DAY },
        { start: 2, minutes: 1 },
      ])
        ids.push(scheduleWindowId(base, start, minutes));
    for (const id of ids) {
      const expected = resolveScenario(missions, id);
      const compact = registry.get(id);
      for (const [runway, direction] of Object.entries(
        expected.airport.directions,
      ))
        assert.equal(
          compact.airport.directions[runway].visualApproach,
          direction.visualApproach,
        );
      assert.equal(
        compact.airport.arrivalTaxiTarget,
        expected.airport.arrivalTaxiTarget,
      );
      assert.deepEqual(compact.assignments, expected.assignments);
      assert.deepEqual(compact.arrivalCrossings, expected.arrivalCrossings);
      assert.deepEqual(
        compact.runwayIntersections,
        expected.runwayIntersections,
      );
      assert.deepEqual(compact.groundRadio, expected.groundRadio);
      assert.equal(towerVocabulary(compact), towerVocabulary(expected));
      for (const [flight, { callsign, arrival }] of Object.entries(
        expected.fleet,
      )) {
        assert.equal(compact.fleet[flight].callsign, callsign);
        assert.equal(compact.fleet[flight].arrival, !!arrival);
        assert.deepEqual(
          compact.groundRoutes.get(flight)?.crossings.map((c) => c.runway) ??
            [],
          expected.groundRoutes.get(flight)?.crossings.map((c) => c.runway) ??
            [],
        );
      }
    }
  }
});
