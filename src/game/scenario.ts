import type { Airport } from '../airports/types.ts';
import type { TrafficSeed, FlightStrip } from './types.ts';

export type ScenarioFlight = FlightStrip & {
  rwy: string;
  due: number;
  type: string;
  color: string;
  airframe?: string;
  departureStand?: string;
};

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
  shortFinal: number;
  rollingBoard?: boolean;
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  traffic: ScenarioFlight[];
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
  return { ...config, seeds, fleet: Object.fromEntries(flights), assignments };
}
export type Mission = ReturnType<typeof defineScenario>;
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
