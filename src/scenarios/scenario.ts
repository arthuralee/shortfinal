import { occurrenceMap, occurrenceFleet, occurrenceId } from './occurrences.ts';
import { type Assignment, validateAssignments } from './assignments.ts';

import { groundRadioPermissions } from './ground-radio.ts';
import { flightIdentity } from '../aircraft/identity.ts';
import { MIN_SEPARATION } from '../simulation/movement/aircraft-dynamics.ts';
import { airframeFor, equipment } from '../aircraft/catalog.ts';
import type { Airport, TaxiRoutes } from '../airports/types.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { TrafficSeed, FlightStrip, Point } from '../simulation/types.ts';

const validPath = (path: Point[], minLength = 1) =>
  path.length >= minLength &&
  path.every(
    (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
  );

export type ScenarioFlight = FlightStrip & {
  rwy: string;
  due: number;
  type: string;
  color: string;
  airframe?: string;
  departureStand?: string;
};

export interface RecordedSchedule {
  // Recorded movement and spawn times in seconds from midnight, local time.
  flights: (ScenarioFlight & { second: number })[];
  presets: SchedulePreset[];
  assignments?: Assignment[];
  timeZoneLabel: string;
}

export interface Scenario {
  weatherReports?: readonly import('../environment/conditions.ts').WeatherReport[];
  id: string;
  default?: true;
  airport: Airport;
  title: string;
  brief: string;
  objective?: string;
  guide: string;
  intro: string;
  summary?: string;
  active: string[];
  boardDate: string;
  date: string;
  scheduleNote?: string;
  start: number;
  duration: number;
  assignment?: Assignment;
  firstDays?: number[];
  fullDuration?: boolean;
  parkingGrace?: number;
  /** Approach speed in m/s for types missing from the performance catalog. */
  approach: number;
  checkIn: number;
  rollingBoard?: boolean;
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  traffic: ScenarioFlight[];
  recordedSchedule?: RecordedSchedule;
  scheduleWindow?: { start: number; minutes: number };
}
function departureRoutes(
  seeds: TrafficSeed[],
  fleet: Record<string, Pick<ScenarioFlight, 'arrival' | 'departureStand'>>,
  airport: Airport,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const groundRoutes = new Map<
    string,
    ReturnType<ReturnType<typeof createAirportGeometry>['groundDeparture']>
  >();
  if (airport.ground) {
    const { groundDeparture } = geometry;
    const routes = new Map<string, ReturnType<typeof groundDeparture>>();
    for (const [id, runway] of seeds) {
      if (fleet[id].arrival) continue;
      const stand = fleet[id].departureStand;
      const key = JSON.stringify([stand, runway]);
      if (!routes.has(key)) routes.set(key, groundDeparture(stand, runway));
      const route = routes.get(key);
      if (route) groundRoutes.set(id, route);
    }
  }
  return groundRoutes;
}

function checkArrivalRoutes(
  traffic: ScenarioFlight[],
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const checked = new Set<string>();
  for (const { id, arrivalStand, arrival, rwy } of traffic) {
    if (arrivalStand === undefined) continue;
    if (!arrival || !arrivalStand)
      throw new Error('Invalid arrival stand for ' + id);
    const key = JSON.stringify([rwy, arrivalStand]);
    if (checked.has(key)) continue;
    for (const exit of geometry.arrivalExits(rwy)) {
      if (!exit.name) throw new Error('Missing arrival exit name for ' + id);
      geometry.groundArrival(rwy, exit.name, arrivalStand);
    }
    checked.add(key);
  }
}

function validatePavements(airport: Airport) {
  for (const [id, { start, end, width }] of Object.entries(airport.pavements)) {
    if (
      !validPath([start, end], 2) ||
      (start[0] === end[0] && start[1] === end[1]) ||
      (width !== undefined && (!Number.isFinite(width) || width <= 0))
    )
      throw new Error(`Invalid runway pavement ${airport.code} ${id}`);
  }
}

function validDepartureEntries(routes: TaxiRoutes) {
  const { entry, alternateEntries } = routes;
  const names = Object.keys(alternateEntries ?? {});
  if (names.length && !entry.name) return false;
  if (entry.name !== undefined) names.push(entry.name);
  return (
    new Set(names).size === names.length &&
    names.every((name) => /^[A-Z]+\d*$/.test(name)) &&
    [entry, ...Object.values(alternateEntries ?? {})].every(
      ({ queue, feed, line }) =>
        validPath(queue) && validPath(feed) && validPath(line),
    )
  );
}

function validateDirections(airport: Airport) {
  for (const [rwy, lane] of Object.entries(airport.directions)) {
    const crosses = [
      ...(lane.cross ? [lane.cross] : []),
      ...Object.values(lane.routes?.exits ?? {}).flatMap(({ crossings = [] }) =>
        crossings.map(({ runway }) => runway),
      ),
    ];
    if (
      !/^(?:0[1-9]|[12]\d|3[0-6])[LRC]?$/.test(rwy) ||
      !Object.hasOwn(airport.pavements, lane.pavement) ||
      (lane.side !== undefined && Math.abs(lane.side) !== 1) ||
      (lane.exitSide !== undefined && Math.abs(lane.exitSide) !== 1) ||
      crosses.some(
        (target) =>
          !Object.hasOwn(airport.directions, target) ||
          airport.directions[target].pavement === lane.pavement,
      ) ||
      (lane.routes
        ? !validDepartureEntries(lane.routes)
        : !validPath(airport.taxi.entry)) ||
      (lane.routes?.exits
        ? Object.values(lane.routes.exits).some(
            ({ exit, crossings = [], ground }) =>
              !validPath(exit, 2) ||
              !validPath(ground, 0) ||
              crossings.some(({ points }) => !validPath(points)),
          )
        : !validPath(airport.taxi.turnoff) || !validPath(airport.taxi.apron, 0))
    )
      throw new Error(`Invalid runway layout ${airport.code} ${rwy}`);
  }
}

function validateRunwayPositions(
  airport: Airport,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const arrivalCrossings = new Map<string, string[][]>();
  for (const [rwy, direction] of Object.entries(airport.directions)) {
    const r = geometry.lane(rwy);
    const exits = geometry.arrivalExits(rwy);
    const inRunway = (x: number) => x >= 0 && x <= r.len;
    const entries = geometry.departureEntries(rwy);
    const invalidEntry = (name?: string) => {
      const [x, z] = geometry.lineEntry(r, undefined, name).at(-1)!;
      return !inRunway(x) || Math.abs(z) > 0.1;
    };
    const area = geometry.protectedArea(rwy);
    const onRunway = (local: Point) =>
      geometry.onRunway(area, geometry.localToWorld(r, local));
    if (
      !inRunway(r.threshold) ||
      (entries.length ? entries.some(invalidEntry) : invalidEntry()) ||
      !Number.isFinite(r.clear) ||
      r.clear < r.halfWidth ||
      (!direction.routes && !inRunway(r.entry)) ||
      exits.some(({ exit }, i) => {
        const [x, z] = exit[0];
        return (
          !inRunway(x) ||
          x >= r.threshold ||
          Math.abs(z) > 0.1 ||
          (i > 0 && x >= exits[i - 1].exit[0][0]) ||
          onRunway(exit[exit.length - 1])
        );
      })
    )
      throw new Error(`Invalid runway positions at ${airport.code} ${rwy}`);
    const paths = exits.map(({ crossings }) =>
      crossings.map(({ runway }) => runway),
    );
    arrivalCrossings.set(rwy, paths);
  }
  return arrivalCrossings;
}

export function defineScenario({ traffic, ...config }: Scenario) {
  const { airport, active } = config;
  const seeds: TrafficSeed[] = [];
  const assignments = new Map<string, string>();
  if (
    config.parkingGrace !== undefined &&
    (!Number.isFinite(config.parkingGrace) || config.parkingGrace < 0)
  )
    throw new Error('Invalid parking grace period for ' + config.id);
  if (!active.length)
    throw new Error('Incomplete airport geometry ' + airport.code);
  validatePavements(airport);
  validateDirections(airport);
  const activeRunways = new Set(active);
  if (activeRunways.size !== active.length)
    throw new Error('Duplicate active runway in ' + config.id);
  for (const rwy of active)
    if (!Object.hasOwn(airport.directions, rwy))
      throw new Error(`Invalid active runway ${rwy} in ${config.id}`);
  const geometry = createAirportGeometry(airport);
  const arrivalCrossings = validateRunwayPositions(airport, geometry);
  const arrivals = new Map<number, Point[]>();
  const flights = traffic.map(({ id, rwy, due, ...flight }) => {
    if (
      !id.trim() ||
      !activeRunways.has(rwy) ||
      (flight.arrival && !arrivalCrossings.get(rwy)?.length) ||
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
    if (flight.arrival) {
      const lane = geometry.lane(rwy);
      const position = geometry.localToWorld(lane, [
        lane.threshold + config.checkIn,
        0,
      ]);
      const simultaneous = arrivals.get(due) ?? [];
      if (
        simultaneous.some(
          ([x, z]) =>
            Math.hypot(x - position[0], z - position[1]) < MIN_SEPARATION,
        )
      )
        throw new Error(`Overlapping arrival ${id} at ${due}s in ${config.id}`);
      simultaneous.push(position);
      arrivals.set(due, simultaneous);
    }
    assignments.set(id, rwy);
    seeds.push([id, rwy, due]);
    return [id, { ...flight, ...flightIdentity(id, flight) }] as const;
  });
  const fleet = Object.fromEntries(flights);
  const airframes = new Map(
    flights.map(([id, { appearance, type }]) => {
      const visualType = appearance && equipment[appearance.equipment]?.type;
      return [id, airframeFor(visualType ?? type)] as const;
    }),
  );
  checkArrivalRoutes(traffic, geometry);
  const groundRoutes = departureRoutes(seeds, fleet, airport, geometry);
  return {
    ...config,
    seeds,
    fleet,
    airframes,
    assignments,
    groundRoutes,
    arrivalCrossings,
    runwayIntersections: geometry.runwayIntersections(),
    groundRadio: groundRadioPermissions({
      airport,
      active,
      seeds,
      fleet,
      groundRoutes,
      geometry,
      arrivalCrossings,
    }),
  };
}
export type Mission = ReturnType<typeof defineScenario>;

export { isArrivalCrossing, isDepartureCrossing } from './crossings.ts';

import {
  type SchedulePreset,
  scenarioId,
  parseAssignment,
  parseContinuous,
  WINDOW_PADDING,
  parseWindow,
  isScheduleWindow,
  scheduleTime,
} from './window.ts';
export {
  MINUTES_PER_DAY,
  isScheduleWindow,
  scheduleTime,
  scheduleWindowId,
} from './window.ts';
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

export function buildAssignment(
  config: Omit<Scenario, 'traffic'>,
  name: string,
): Mission {
  const a = config.recordedSchedule?.assignments?.find((a) => a.id === name);
  if (!a) throw new Error('Unknown assignment ' + name);
  const mission = buildScheduleWindow(
    config,
    a.start,
    a.minutes,
    config.id + '@shift-' + a.id,
  );
  const release = a.releaseAfter ?? 0;
  const seeds = mission.seeds
    .map(([id, rwy, due]): TrafficSeed => [
      id,
      rwy,
      mission.fleet[id].arrival ? due : Math.max(due, release),
    ])
    .sort((a, b) => a[2] - b[2]);
  return {
    ...mission,
    seeds,
    title: a.title,
    assignment: a,
    brief: a.brief,
    guide: a.brief + ' ' + config.guide,
    summary: a.title + ' · ' + mission.summary,
  };
}

export function buildContinuous(
  config: Omit<Scenario, 'traffic'>,
  start: number,
) {
  const id = config.id + '@live' + start;
  const schedule = config.recordedSchedule;
  if (!schedule?.flights.length || !parseContinuous(id))
    throw new Error('Invalid continuous schedule');
  const flights = schedule.flights
    .map((f) => {
      const delta = f.due - start * 60;
      const day = -Math.floor(delta / 86400);
      return {
        day,
        flight: { ...f, due: delta + day * 86400, scheduledOrder: f.second },
      };
    })
    .sort((a, b) => a.flight.due - b.flight.due);
  const mission = defineScenario({
    ...config,
    id,
    start: start * 60,
    duration: Number.MAX_SAFE_INTEGER,
    rollingBoard: true,
    scheduleWindow: undefined,
    firstDays: flights.map((f) => f.day),
    summary:
      'Continuous · ' + scheduleTime(start) + ' ' + schedule.timeZoneLabel,
    brief: 'Continuous · ' + scheduleTime(start) + ' ' + schedule.timeZoneLabel,
    guide:
      'Work the repeating daily timetable. Pause to end your session and review traffic.',
    traffic: flights.map((f) => f.flight),
  });
  return {
    ...mission,
    seeds: mission.seeds.map(([key, rwy, due]): TrafficSeed => [
      occurrenceId(key),
      rwy,
      due,
    ]),
    assignments: occurrenceMap(mission.assignments),
    groundRadio: occurrenceMap(mission.groundRadio),
    groundRoutes: occurrenceMap(mission.groundRoutes),
    airframes: occurrenceMap(mission.airframes),
    fleet: occurrenceFleet(mission.fleet),
  };
}

const lastWindows = new WeakMap<Mission, Mission>();
export function resolveScenario(
  registry: ReadonlyMap<string, Mission>,
  id: string,
) {
  const existing = registry.get(id);
  if (existing || typeof id !== 'string') return existing;
  const timed = parseWindow(id);
  const assignment = parseAssignment(id);
  const window = timed ?? parseContinuous(id);
  if (assignment) {
    const source = registry.get(assignment.base);
    if (
      !source?.recordedSchedule?.assignments?.some(
        (a) => a.id === assignment.name,
      )
    )
      return;
    return buildAssignment(source, assignment.name);
  }
  if (!window) return;
  const { base, start } = window;
  const mission = registry.get(base);
  if (!mission?.recordedSchedule) return;
  const cached = lastWindows.get(mission);
  if (cached?.id === id) return cached;
  const selected = timed
    ? buildScheduleWindow(mission, start, timed.minutes, id)
    : buildContinuous(mission, start);
  lastWindows.set(mission, selected);
  return selected;
}

export function register(missions: Mission[]) {
  const registry = new Map<string, Mission>();
  const airports = new Map<string, Airport>();
  for (const m of missions) {
    if (m.recordedSchedule) validateAssignments(m.recordedSchedule);
    if (typeof m.id !== 'string' || !scenarioId.test(m.id))
      throw new Error(`Invalid scenario ID ${JSON.stringify(m.id)}`);
    if (registry.has(m.id)) throw new Error('Duplicate scenario ' + m.id);
    const airport = airports.get(m.airport.code);
    if (airport && airport !== m.airport)
      throw new Error('Conflicting airport definitions for ' + m.airport.code);
    airports.set(m.airport.code, m.airport);
    registry.set(m.id, m);
  }
  return registry;
}
