import type { RecordedSchedule } from './scenario.ts';

export interface SchedulePreset {
  label: string;
  description?: string;
  assignmentId?: string;
  start: number;
  minutes: number;
}

export const MINUTES_PER_DAY = 24 * 60;
export const WINDOW_PADDING = 240;
const scenarioIdPattern = '[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*';
export const scenarioId = new RegExp(`^${scenarioIdPattern}$`);
const windowId = new RegExp(`^(${scenarioIdPattern})@(\\d{1,4})\\+(\\d{1,4})$`);
export const isScheduleWindow = (start: number, minutes: number) =>
  Number.isInteger(start) &&
  Number.isInteger(minutes) &&
  start >= 0 &&
  minutes > 0 &&
  start + minutes <= MINUTES_PER_DAY;
export const scheduleWindowId = (id: string, start: number, minutes: number) =>
  `${id}@${start}+${minutes}`;
export const scheduleTime = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export function parseWindow(id: string) {
  const match = windowId.exec(id);
  if (!match) return;
  const [, base, from, duration] = match;
  const start = Number(from),
    minutes = Number(duration);
  if (
    isScheduleWindow(start, minutes) &&
    scheduleWindowId(base!, start, minutes) === id
  )
    return { base: base!, start, minutes };
}

const liveId = new RegExp(`^(${scenarioIdPattern})@live(0|[1-9]\\d{0,3})$`);
export function parseContinuous(id: string) {
  const match = liveId.exec(id);
  if (match && Number(match[2]) < MINUTES_PER_DAY)
    return { base: match[1]!, start: Number(match[2]) };
}

const assignmentId = new RegExp(
  `^(${scenarioIdPattern})@shift-(${scenarioIdPattern})$`,
);
export function parseAssignment(id: string) {
  const match = assignmentId.exec(id);
  if (match) return { base: match[1]!, name: match[2]! };
}

export const scheduleFlights = (
  schedule: RecordedSchedule,
  start: number,
  minutes: number,
) =>
  schedule.flights.filter(
    (f) => f.second >= start * 60 && f.second < (start + minutes) * 60,
  );

export function scheduleWindowTraffic(
  schedule: RecordedSchedule,
  start: number,
  minutes: number,
) {
  if (!isScheduleWindow(start, minutes))
    throw new Error('Invalid recorded schedule window');
  const flights = scheduleFlights(schedule, start, minutes).sort(
    (a, b) => a.due - b.due,
  );
  const preset = schedule.presets.some(
    (p) => p.start === start && p.minutes === minutes,
  );
  const earliestStart = start * 60 - WINDOW_PADDING;
  const opening = flights.find((flight) => !flight.departureStand);
  const clockStart =
    preset && opening?.arrival
      ? Math.max(earliestStart, Math.floor(opening.due))
      : earliestStart;
  const clockEnd = (start + minutes) * 60 + WINDOW_PADDING;
  const traffic = flights.map((f) => ({
    ...f,
    due: f.departureStand
      ? Math.max(0, f.due - clockStart)
      : f.due - clockStart,
  }));
  return { start: clockStart, duration: clockEnd - clockStart, traffic };
}
