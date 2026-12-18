import type { Point, TrafficSeed, FlightStrip } from './types.ts';
export interface TaxiExit {
  exit: Point[];
  cross?: Point[];
  ground: Point[];
}

export interface TaxiRoutes {
  entry: { queue: Point[]; feed: Point[]; line: Point[] };
  exits?: Record<string, TaxiExit>;
}

export interface Airport {
  code: string;
  name: string;
  city: string;
  frequency: string;
  departure: string;
  departureAliases?: string[];
  groundFrequency?: string;
  pavements: Record<string, { start: Point; end: Point }>;
  directions: Record<
    string,
    {
      pavement: string;
      reverse?: boolean;
      side?: 1 | -1;
      taxiIn?: boolean;
      cross?: string;
      axis: string;
      routes?: TaxiRoutes;
    }
  >;
  taxi: {
    hold: number;
    queue: number;
    entry: Point[];
    turnoff: Point[];
    apron: Point[];
  };
  layout: {
    threshold: number;
    entry: number;
    exit: number;
    lateExit: number;
    clear: number;
  };
  view: {
    x: number;
    z: number;
    height: number;
    pan: number;
    mobilePan: number;
    zoom: number;
  };
  camera: { x: number; y: number; z: number };
  exhibits: [string, number, number, number][];
}
export interface Scenario {
  id: string;
  airport: Airport;
  title: string;
  brief: string;
  guide: string;
  intro: string;
  summary?: string;
  active: string[];
  boardDate: string;
  date: string;
  start: number;
  duration: number;
  fullDuration?: boolean;
  approach: number;
  checkIn: number;
  shortFinal: number;
  rollingBoard?: boolean;
  bounds: { xMin: number; xMax: number; zMin: number; zMax: number };
  seeds: TrafficSeed[];
  fleet: Record<
    string,
    Omit<FlightStrip, 'id'> & { color: string; airframe: string }
  >;
  allowUnscopedRadio?: boolean;
}
export function defineScenario(config: Scenario) {
  const { airport, active, seeds, fleet } = config;
  const assignments = new Map<string, string>();
  if (
    !airport.taxi.turnoff.length ||
    !airport.taxi.entry.length ||
    !active.length
  )
    throw new Error('Incomplete airport geometry ' + airport.code);
  for (const rwy of active) {
    const lane = airport.directions[rwy];
    if (
      !/^(?:0[1-9]|[12]\d|3[0-6])[LRC]?$/.test(rwy) ||
      !lane ||
      !airport.pavements[lane.pavement] ||
      (lane.cross && !active.includes(lane.cross))
    )
      throw new Error('Invalid runway layout ' + rwy);
  }
  for (const [id, rwy, due] of seeds) {
    if (
      !Object.hasOwn(fleet, id) ||
      !active.includes(rwy) ||
      assignments.has(id) ||
      !Number.isFinite(due) ||
      due < 0 ||
      due >= config.duration
    )
      throw new Error('Invalid traffic assignment ' + id);
    assignments.set(id, rwy);
  }
  if (assignments.size !== Object.keys(fleet).length)
    throw new Error('Unscheduled aircraft in ' + config.id);
  return { ...config, assignments };
}
export type Mission = ReturnType<typeof defineScenario>;
export function register(missions: Mission[]) {
  const registry = new Map<string, Mission>();
  for (const m of missions) {
    if (registry.has(m.id)) throw new Error('Duplicate scenario ' + m.id);
    registry.set(m.id, m);
  }
  return registry;
}
