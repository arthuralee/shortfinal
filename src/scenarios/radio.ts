import type { GroundRadioPermission } from './ground-radio.ts';
import type { Airport } from '../airports/types.ts';
import { occurrenceFleet, occurrenceMap } from './occurrences.ts';
import { parseAssignment, parseWindow, parseContinuous } from './window.ts';

type Crossing = { runway: string };
type Direction = {
  visualApproach?: string;
  routes?: { exits?: Record<string, { crossings?: Crossing[] }> };
};
export interface RadioMission {
  airport: Pick<
    Airport,
    'code' | 'city' | 'departure' | 'departureAliases' | 'arrivalTaxiTarget'
  > & {
    directions: Record<string, Direction>;
  };
  assignments: ReadonlyMap<string, string>;
  fleet: Record<
    string,
    { callsign: string; arrival?: boolean; voiceIndex?: number }
  >;
  groundRoutes: ReadonlyMap<string, { crossings: Crossing[] } | undefined>;
  arrivalCrossings: ReadonlyMap<string, string[][]>;
  runwayIntersections: ReadonlyMap<string, string[]>;
  groundRadio?: ReadonlyMap<string, GroundRadioPermission>;
}
export type RadioRegistry = { get(id: string): RadioMission | undefined };
export type RadioFlight = [
  id: string,
  callsign: string,
  voice: number,
  runway: string,
  arrival: boolean,
  crossings: string[],
  second?: number | null,
  ground?: GroundRadioPermission,
];
export interface RadioManifest {
  airport: RadioMission['airport'];
  arrivals: [string, string[][]][];
  intersections: [string, string[]][];
  base: RadioFlight[];
  schedule?: RadioFlight[];
  assignments?: { id: string; start: number; minutes: number }[];
}

function repeat(mission: RadioMission): RadioMission {
  return {
    ...mission,
    assignments: occurrenceMap(mission.assignments),
    groundRoutes: occurrenceMap(mission.groundRoutes),
    groundRadio: occurrenceMap(mission.groundRadio!),
    fleet: occurrenceFleet(mission.fleet),
  };
}
function scopeFor(id: string) {
  const window = parseWindow(id);
  const continuous = parseContinuous(id);
  const assignment = parseAssignment(id);
  return {
    window,
    continuous,
    assignment,
    base: assignment?.base ?? window?.base ?? continuous?.base ?? id,
  };
}
function inWindow(
  second: number | undefined | null,
  window?: { start: number; minutes: number },
) {
  return (
    !window ||
    (typeof second === 'number' &&
      second >= window.start * 60 &&
      second < (window.start + window.minutes) * 60)
  );
}
// Decode one scenario at a time. A custom window must never authorize a
// callsign or runway assignment from the rest of the recorded day.
export function radioRegistry(records: [string, string][]): RadioRegistry {
  const sources = new Map(records);
  let decoded: { base: string; data: RadioManifest } | undefined;
  let last: { id: string; mission: RadioMission } | undefined;
  return {
    get(id) {
      if (!id || typeof id !== 'string') return;
      if (last?.id === id) return last.mission;
      const { window: timed, continuous, assignment, base } = scopeFor(id);
      const source = sources.get(base);
      if (!source) return;
      if (decoded?.base !== base) decoded = { base, data: JSON.parse(source) };
      const { airport, arrivals, base: initial, schedule } = decoded.data;
      const window = assignment
        ? decoded.data.assignments?.find((a) => a.id === assignment.name)
        : timed;
      if (assignment && !window) return;
      if ((window || continuous) && !schedule) return;
      const assignments = new Map<string, string>();
      const groundRoutes = new Map<string, { crossings: Crossing[] }>();
      const groundRadio = new Map<string, GroundRadioPermission>();
      const fleet: RadioMission['fleet'] = Object.create(null);
      for (const [
        flight,
        callsign,
        voiceIndex,
        rwy,
        arrival,
        crossings,
        second,
        ground,
      ] of window || continuous ? schedule! : initial) {
        if (!inWindow(second, window)) continue;
        if (ground) groundRadio.set(flight, ground);
        assignments.set(flight, rwy);
        fleet[flight] = { callsign, voiceIndex, arrival };
        if (crossings.length)
          groundRoutes.set(flight, {
            crossings: crossings.map((runway) => ({ runway })),
          });
      }
      const mission = {
        airport,
        assignments,
        groundRoutes,
        groundRadio,
        fleet,
        arrivalCrossings: new Map(arrivals),
        runwayIntersections: new Map(decoded.data.intersections),
      };
      last = { id, mission: continuous ? repeat(mission) : mission };
      return last.mission;
    },
  };
}
