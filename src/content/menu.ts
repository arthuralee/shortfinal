import type { AirportScenery } from '../render/scenery.ts';
import type {
  Mission,
  Scenario,
  RecordedSchedule,
} from '../scenarios/scenario.ts';
import { WINDOW_PADDING, scheduleTime } from '../scenarios/window.ts';

export type Minute = [minute: number, count: number, arrivalDue: number | null];
export type Timetable = Pick<
  RecordedSchedule,
  'timeZoneLabel' | 'presets' | 'assignments'
> & {
  minutes: Minute[];
  openings: number[];
};
export type MenuEntry = Pick<
  Mission,
  | 'id'
  | 'title'
  | 'brief'
  | 'objective'
  | 'intro'
  | 'default'
  | 'duration'
  | 'guide'
  | 'scheduleWindow'
> & {
  airport: Pick<
    Mission['airport'],
    'code' | 'name' | 'city' | 'frequency' | 'menuImage'
  >;
  fixedWeather?: boolean;
  flights: number;
  timing?: () => Promise<Timetable>;
  load: () => Promise<Scenario>;
  scenery?: () => Promise<AirportScenery>;
};

export function windowPreview(
  schedule: Timetable,
  start: number,
  minutes: number,
) {
  const end = start + minutes;
  let count = 0,
    first = Infinity,
    next: number | undefined;
  for (const [at, n, due] of schedule.minutes) {
    if (at < start) continue;
    if (at >= end) {
      next = at;
      break;
    }
    count += n;
    if (due !== null) first = Math.min(first, due);
  }
  const index = schedule.presets.findIndex(
    (p) => p.start === start && p.minutes === minutes,
  );
  const clock = schedule.openings[index] ?? start * 60 - WINDOW_PADDING;
  const label =
    scheduleTime(start) +
    '–' +
    scheduleTime(end) +
    ' ' +
    schedule.timeZoneLabel;
  return {
    count,
    next,
    first: Number.isFinite(first) ? first - clock : undefined,
    brief:
      label +
      ' · ' +
      count +
      ' recorded ' +
      (count === 1 ? 'movement' : 'movements'),
  };
}
