import type { FlightStrip, Shift } from '../simulation/types.ts';

export type StripGroup = 'arrival' | 'departure';
export const hasFlightStrip = (p: FlightStrip) =>
  !!p && p.phase !== 'departed' && (!p.groundHandoff || !!p.nextCrossingRunway);

export function flightBoard(s: Shift) {
  const rollingBoard = s.rollingBoard;
  const rows = s.schedule?.length
    ? s.schedule.map((seed) => s.planes[seed.id] || seed)
    : Object.values(s.planes);
  const out: Record<StripGroup, FlightStrip[]> = {
    arrival: [],
    departure: [],
  };
  for (const p of rows) {
    if (!hasFlightStrip(p)) continue;
    const group = p.arrival ? 'arrival' : 'departure';
    out[group].push(p);
  }
  for (const name of ['arrival', 'departure'] as const) {
    const group = out[name];
    group.sort((a, b) =>
      rollingBoard
        ? (a.scheduledOrder ?? 0) - (b.scheduledOrder ?? 0)
        : (a.scheduledLocal ?? '').localeCompare(b.scheduledLocal ?? '') ||
          (a.due ?? 0) - (b.due ?? 0),
    );
    if (rollingBoard) {
      let upcoming = 0;
      out[name] = group.filter((p) => s.planes[p.id] || ++upcoming <= 3);
    }
  }
  return out;
}
