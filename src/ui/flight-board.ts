import type {
  Aircraft,
  ControlMode,
  FlightStrip,
  Shift,
} from '../simulation/types.ts';

export type StripGroup = 'arrival' | 'departure';
type BoardFlight = FlightStrip & Partial<Pick<Aircraft, 'controller'>>;
type BoardShift = Pick<Shift, 'rollingBoard' | 'schedule' | 'controlMode'> & {
  planes: Record<string, BoardFlight>;
};
const stripKinds = ['arrival', 'departure'] as const;

export function hasFlightStrip(
  p: BoardFlight | undefined,
  mode: ControlMode = 'tower',
) {
  if (!p || p.phase === 'departed') return false;
  if (mode === 'tower') return !p.groundHandoff || !!p.nextCrossingRunway;
  if (p.phase === 'parked') return false;
  if (mode === 'combined') return true;
  if (!p.controller) return !p.arrival;
  return p.controller === 'ground' || p.controller === 'ramp';
}

export function flightBoard(s: BoardShift) {
  const rollingBoard = s.rollingBoard;
  const rows = s.schedule?.length
    ? s.schedule.map((seed) =>
        Object.hasOwn(s.planes, seed.id) ? s.planes[seed.id] : seed,
      )
    : Object.values(s.planes);
  const out: Record<StripGroup, FlightStrip[]> = {
    arrival: [],
    departure: [],
  };
  for (const p of rows) {
    if (!hasFlightStrip(p, s.controlMode)) continue;
    const group = p.arrival ? 'arrival' : 'departure';
    out[group].push(p);
  }
  for (const name of stripKinds) {
    const group = out[name];
    group.sort((a, b) =>
      rollingBoard
        ? (a.scheduledOrder ?? 0) - (b.scheduledOrder ?? 0)
        : (a.scheduledLocal ?? '').localeCompare(b.scheduledLocal ?? '') ||
          (a.due ?? 0) - (b.due ?? 0),
    );
    if (rollingBoard) {
      let upcoming = 0;
      out[name] = group.filter(
        (p) => Object.hasOwn(s.planes, p.id) || ++upcoming <= 3,
      );
    }
  }
  return out;
}

export function stripGroups(shift: BoardShift) {
  const board = flightBoard(shift);
  return stripKinds.map((kind) => ({
    kind,
    active: board[kind].filter((flight) =>
      Object.hasOwn(shift.planes, flight.id),
    ),
    upcoming: board[kind].filter(
      (flight) => !Object.hasOwn(shift.planes, flight.id),
    ),
  }));
}
