import { windowPreview, type MenuEntry, type Timetable } from './menu.ts';
import { MINUTES_PER_DAY, scheduleTime } from '../scenarios/window.ts';

export interface ScenarioChoice {
  entry: MenuEntry;
  title: string;
  description?: string;
  flights: number;
  duration: number;
  window?: { start: number; minutes: number };
  assignment?: string;
  brief?: string;
}

export function initialWindow(entry: MenuEntry, schedule: Timetable) {
  const { start, minutes } = entry.scheduleWindow ??
    schedule.presets[0] ?? {
      start: 0,
      minutes: MINUTES_PER_DAY,
    };
  return { start, minutes };
}

export function scenarioChoices(
  entry: MenuEntry,
  schedule?: Timetable,
): ScenarioChoice[] {
  if (!schedule) {
    const { title, flights, duration } = entry;
    const period = entry.scheduleWindow;
    return [
      {
        entry,
        title,
        flights,
        duration: period ? period.minutes * 60 : duration,
        description: period ? scheduleTime(period.start) : undefined,
      },
    ];
  }
  const assignments = new Map(schedule.assignments?.map((a) => [a.id, a]));
  const choices: ScenarioChoice[] = [];
  function add(
    title: string,
    description: string | undefined,
    start: number,
    minutes: number,
    assignment?: string,
  ) {
    const { count } = windowPreview(schedule!, start, minutes);
    const brief = assignment ? assignments.get(assignment)?.brief : undefined;
    choices.push({
      entry,
      title,
      description,
      flights: count,
      duration: minutes * 60,
      window: { start, minutes },
      assignment,
      brief,
    });
    if (assignment) assignments.delete(assignment);
  }
  for (const p of schedule.presets)
    add(p.label, p.description, p.start, p.minutes, p.assignmentId);
  for (const a of assignments.values())
    add(a.title, a.description, a.start, a.minutes, a.id);
  if (!choices.length) {
    const { start, minutes } = initialWindow(entry, schedule);
    add(entry.title, undefined, start, minutes);
  }
  return choices;
}
