import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Shift,
} from '../types.ts';
import type { createRunwayOccupancy } from './occupancy.ts';
import {
  aircraftOrder,
  aircraftSnapshot,
  type AircraftSnapshot,
} from '../movement/snapshot.ts';

type Geometry = ReturnType<typeof createAirportGeometry>;
type Issue = (s: Shift, id: string, intent: CommandIntent) => CommandResult;

// Reserve intersecting strips as well as reciprocal directions. Parallel
// runways must still be usable at the same time.
function runwayConflicts(mission: Mission, geometry: Geometry) {
  const names = Object.keys(mission.airport.directions);
  const conflicts = new Map<string, Set<string>>();
  for (const a of names) {
    const { start, end } = mission.airport.pavements[geometry.lane(a).pavement];
    const shared = new Set<string>();
    for (const b of names) {
      const lane = geometry.protectedArea(b);
      if (
        geometry.samePavement(a, b) ||
        geometry.segmentThrough(lane, start, end, lane.clear)
      )
        shared.add(b);
    }
    conflicts.set(a, shared);
  }
  return (a: string, b: string) =>
    !!(conflicts.get(a)?.has(b) || conflicts.get(b)?.has(a));
}

export function createSimulatedTower(
  mission: Mission,
  geometry: Geometry,
  active: (runway: string) => boolean,
  reservation: ReturnType<typeof createRunwayOccupancy>['reservation'],
  clearOfApronTraffic: (
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) => boolean,
  execute: Issue,
) {
  const conflicts = runwayConflicts(mission, geometry);

  const secondsToLanding = (p: Aircraft) =>
    (p.motion.x - geometry.lane(p.rwy).threshold) / p.motion.spd;
  function busy(
    p: Aircraft,
    runway: string,
    planes: Aircraft[],
    seconds: number,
  ) {
    return planes.some((o) => {
      if (o === p) return false;
      if (reservation(o, runway)) return true;
      const other = o.crossingRunway ?? o.rwy;
      if (!conflicts(runway, other)) return false;
      if (o.phase === 'final') return secondsToLanding(o) < seconds;
      return reservation(o, other);
    });
  }
  function routine(p: Aircraft, planes: Aircraft[]): CommandIntent | undefined {
    switch (p.phase) {
      case 'final':
        if (!p.clear) return { action: 'land', runway: p.rwy };
        if (
          secondsToLanding(p) < 8 &&
          planes.some((o) => o !== p && reservation(o, p.rwy))
        )
          return { action: 'around', runway: p.rwy };
        break;
      case 'airborne':
        return { action: 'handoff', runway: p.rwy };
      case 'vacated':
        if (
          !p.arrival ||
          p.crossedRunway ||
          !p.nextCrossingRunway ||
          !active(p.nextCrossingRunway)
        )
          return { actions: [{ action: 'handoffGround' }] };
        break;
    }
  }

  return function coordinate(s: Shift, planes: Aircraft[]) {
    const requests: Aircraft[] = [];
    for (const p of planes) {
      if (p.controller !== 'tower') continue;
      const intent = routine(p, planes);
      if (intent) execute(s, p.id, intent);
      else if (
        p.phase === 'holdingCross' ||
        (p.phase === 'holding' && p.readyAt === undefined)
      )
        requests.push(p);
    }
    if (!requests.length) return;
    const snapshot = planes.map(aircraftSnapshot);
    const reserved: string[] = [];
    requests.sort(
      (a, b) =>
        Number(!!b.arrival) - Number(!!a.arrival) ||
        (a.departureHoldAt ?? a.due) - (b.departureHoldAt ?? b.due) ||
        aircraftOrder(a, b),
    );
    for (const p of requests) {
      const crossing = p.phase === 'holdingCross';
      const runway = crossing
        ? (p.holdShortRunway ?? p.nextCrossingRunway)
        : p.rwy;
      if (
        !runway ||
        !active(runway) ||
        reserved.some((other) => conflicts(runway, other))
      )
        continue;
      // Include lineup, thrust buildup, the roll to rotation, and time to climb clear.
      const margin = crossing
        ? 30
        : 30 + p.motion.perf.rotation / p.motion.perf.takeoffAccel;
      if (busy(p, runway, planes, margin)) continue;
      if (crossing && p.arrival && !clearOfApronTraffic(p, snapshot)) continue;
      const result = execute(
        s,
        p.id,
        crossing
          ? { actions: [{ action: 'cross', runway }] }
          : { action: 'takeoff', runway },
      );
      if (!result.error) reserved.push(runway);
    }
  };
}
