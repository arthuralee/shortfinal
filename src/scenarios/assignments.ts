import { isScheduleWindow, scenarioId } from './window.ts';
import type { RecordedSchedule } from './scenario.ts';

export interface Assignment {
  id: string;
  title: string;
  description?: string;
  brief: string;
  start: number;
  minutes: number;
  seed: number;
  // Seconds from opening until Ramp releases outbound traffic.
  releaseAfter?: number;
}
export function validateAssignments(schedule: RecordedSchedule) {
  const ids = new Set<string>();
  for (const a of schedule.assignments ?? []) {
    if (
      !scenarioId.test(a.id) ||
      ids.has(a.id) ||
      !a.title.trim() ||
      !a.brief.trim() ||
      !Number.isSafeInteger(a.seed) ||
      !isScheduleWindow(a.start, a.minutes) ||
      !Number.isSafeInteger(a.releaseAfter ?? 0) ||
      (a.releaseAfter ?? 0) < 0 ||
      (a.releaseAfter ?? 0) >= a.minutes * 60 ||
      !schedule.flights.some(
        (f) =>
          f.second >= a.start * 60 && f.second < (a.start + a.minutes) * 60,
      )
    )
      throw new Error('Invalid recorded assignment ' + a.id);
    ids.add(a.id);
  }
  for (const preset of schedule.presets) {
    if (preset.assignmentId === undefined) continue;
    const match = schedule.assignments?.find(
      (a) => a.id === preset.assignmentId,
    );
    if (
      !match ||
      match.start !== preset.start ||
      match.minutes !== preset.minutes
    )
      throw new Error('Mismatched preset assignment ' + preset.assignmentId);
  }
}
