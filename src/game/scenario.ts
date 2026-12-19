import type { Airport } from '../airports/types.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { TrafficSeed, FlightStrip } from './types.ts';

export type ScenarioFlight = FlightStrip & {
  rwy: string;
  due: number;
  type: string;
  color: string;
  airframe?: string;
  departureStand?: string;
};

export interface SchedulePreset {
  label: string;
  start: number;
  minutes: number;
}

export interface RecordedSchedule {
  // Recorded movement and spawn times in seconds from midnight, local time.
  flights: (ScenarioFlight & { second: number })[];
  presets: SchedulePreset[];
  timeZoneLabel: string;
}

export interface Scenario {
  id: string;
  default?: true;
  airport: Airport;
  title: string;
  brief: string;
  guide: string;
  intro: string;
  summary?: string;
  active: string[];
  boardDate: string;
  date: string;
  scheduleNote?: string;
  start: number;
  duration: number;
  fullDuration?: boolean;
  approach: number;
  checkIn: number;
  rollingBoard?: boolean;
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  traffic: ScenarioFlight[];
  recordedSchedule?: RecordedSchedule;
  scheduleWindow?: { start: number; minutes: number };
  allowUnscopedRadio?: boolean;
}
export function defineScenario({ traffic, ...config }: Scenario) {
  const { airport, active } = config;
  const seeds: TrafficSeed[] = [];
  const assignments = new Map<string, string>();
  if (
    !airport.taxi.turnoff.length ||
    !airport.taxi.entry.length ||
    !active.length
  )
    throw new Error('Incomplete airport geometry ' + airport.code);
  for (const [id, { start, end, width }] of Object.entries(airport.pavements)) {
    if (
      ![...start, ...end].every(Number.isFinite) ||
      (start[0] === end[0] && start[1] === end[1]) ||
      (width !== undefined && (!Number.isFinite(width) || width <= 0))
    )
      throw new Error(`Invalid runway pavement ${airport.code} ${id}`);
  }
  for (const [rwy, lane] of Object.entries(airport.directions)) {
    if (
      !/^(?:0[1-9]|[12]\d|3[0-6])[LRC]?$/.test(rwy) ||
      !Object.hasOwn(airport.pavements, lane.pavement) ||
      (lane.cross && !Object.hasOwn(airport.directions, lane.cross)) ||
      (Object.values(lane.routes?.exits ?? {}).some((route) => route.cross) &&
        !lane.cross)
    )
      throw new Error(`Invalid runway layout ${airport.code} ${rwy}`);
  }
  const activeRunways = new Set(active);
  if (activeRunways.size !== active.length)
    throw new Error('Duplicate active runway in ' + config.id);
  for (const rwy of active) {
    const lane = airport.directions[rwy];
    if (
      !Object.hasOwn(airport.directions, rwy) ||
      (lane.cross && !activeRunways.has(lane.cross))
    )
      throw new Error(`Invalid active runway ${rwy} in ${config.id}`);
  }
  const flights = traffic.map(({ id, rwy, due, ...flight }) => {
    if (
      !id.trim() ||
      !activeRunways.has(rwy) ||
      assignments.has(id) ||
      !Number.isFinite(due) ||
      due < 0 ||
      due >= config.duration
    )
      throw new Error(`Invalid traffic assignment ${id} in ${config.id}`);
    if (
      flight.departureStand !== undefined &&
      (flight.arrival ||
        !airport.ground?.stands[flight.departureStand]?.departures[rwy])
    )
      throw new Error(`Invalid departure stand for ${id} in ${config.id}`);
    assignments.set(id, rwy);
    seeds.push([id, rwy, due]);
    return [id, flight] as const;
  });
  const fleet = Object.fromEntries(flights);
  const groundRoutes = new Map<
    string,
    ReturnType<ReturnType<typeof createAirportGeometry>['groundDeparture']>
  >();
  if (airport.ground) {
    const { groundDeparture } = createAirportGeometry(airport);
    for (const [id, runway] of seeds) {
      if (fleet[id].arrival) continue;
      const route = groundDeparture(fleet[id].departureStand, runway);
      if (route) groundRoutes.set(id, route);
    }
  }
  return { ...config, seeds, fleet, assignments, groundRoutes };
}
export type Mission = ReturnType<typeof defineScenario>;

export function isDepartureCrossing(
  mission: Mission,
  id: string,
  runway: string,
) {
  return mission.groundRoutes
    .get(id)
    ?.crossings.some((c) => c.runway === runway);
}

export const MINUTES_PER_DAY = 24 * 60;
const WINDOW_PADDING = 240;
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
export const scheduleFlights = (
  schedule: RecordedSchedule,
  start: number,
  minutes: number,
) =>
  schedule.flights.filter(
    (f) => f.second >= start * 60 && f.second < (start + minutes) * 60,
  );

export function buildScheduleWindow(
  config: Omit<Scenario, 'traffic' | 'start' | 'duration'>,
  start: number,
  minutes: number,
  id = config.id,
) {
  if (!config.recordedSchedule || !isScheduleWindow(start, minutes))
    throw new Error('Invalid recorded schedule window');
  const schedule = config.recordedSchedule;
  const flights = scheduleFlights(schedule, start, minutes).sort(
    (a, b) => a.due - b.due,
  );
  const preset = schedule.presets.some(
    (p) => p.start === start && p.minutes === minutes,
  );
  const earliestStart = start * 60 - WINDOW_PADDING;
  const opening = flights.find((flight) => !flight.departureStand);
  // A gate departure scheduled before the opening starts at its stand at time zero.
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
  const window = `${scheduleTime(start)}–${scheduleTime(start + minutes)} ${config.recordedSchedule.timeZoneLabel}`;
  const count = `${traffic.length} recorded ${traffic.length === 1 ? 'movement' : 'movements'}`;
  return defineScenario({
    ...config,
    id,
    brief: `${window} · ${count}`,
    summary: `${config.date} · ${window}`,
    start: clockStart,
    duration: clockEnd - clockStart,
    scheduleWindow: { start, minutes },
    traffic,
  });
}

const lastWindows = new WeakMap<Mission, Mission>();
export function resolveScenario(
  registry: ReadonlyMap<string, Mission>,
  id: string,
) {
  const existing = registry.get(id);
  if (existing || typeof id !== 'string') return existing;
  const window = /^([a-zA-Z0-9]+)@(\d{1,4})\+(\d{1,4})$/.exec(id);
  if (!window) return;
  const [, base, from, duration] = window;
  const start = Number(from),
    minutes = Number(duration);
  const mission = registry.get(base);
  if (
    !mission?.recordedSchedule ||
    !isScheduleWindow(start, minutes) ||
    scheduleWindowId(base, start, minutes) !== id
  )
    return;
  const cached = lastWindows.get(mission);
  if (cached?.id === id) return cached;
  const selected = buildScheduleWindow(mission, start, minutes, id);
  lastWindows.set(mission, selected);
  return selected;
}

export function register(missions: Mission[]) {
  const registry = new Map<string, Mission>();
  const airports = new Map<string, Airport>();
  for (const m of missions) {
    if (registry.has(m.id)) throw new Error('Duplicate scenario ' + m.id);
    const airport = airports.get(m.airport.code);
    if (airport && airport !== m.airport)
      throw new Error('Conflicting airport definitions for ' + m.airport.code);
    airports.set(m.airport.code, m.airport);
    registry.set(m.id, m);
  }
  return registry;
}
