import { test } from 'node:test';
import assert from 'node:assert/strict';
import entries from '#content/menu';
import { scenarioChoices, initialWindow } from '../scenario-choices.ts';
import { validateAssignments } from '../../scenarios/assignments.ts';

test('curated windows keep the assignment identity and count, including two different afternoon shifts', async () => {
  const entry = entries.find((m) => m.id === 'sfoSchedule')!;
  const schedule = await entry.timing!();
  assert.deepEqual(initialWindow(entry, schedule), { start: 810, minutes: 30 });
  assert.deepEqual(
    scenarioChoices(entry, schedule).map((c) => [
      c.title,
      c.flights,
      c.window?.start,
      c.assignment,
    ]),
    [
      ['Early morning', 11, 390, 'first-light'],
      ['Afternoon operations', 22, 810, undefined],
      ['Morning rush', 47, 630, 'peak'],
      ['Ramp release', 22, 810, 'ramp-release'],
    ],
  );
  const data = (await entry.load()).recordedSchedule!;
  for (const assignment of ['unknown', 'peak']) {
    assert.throws(
      () =>
        validateAssignments({
          ...data,
          presets: [{ ...data.presets[0]!, assignmentId: assignment }],
        }),
      /Mismatched preset assignment/,
    );
  }
});

test('standalone scenarios remain playable without a timetable', () => {
  const entry = entries.find((m) => !m.timing)!;
  const [choice] = scenarioChoices(entry);
  assert.equal(choice?.entry, entry);
  assert.equal(choice?.duration, entry.duration);
  assert.equal(choice?.window, undefined);
});
