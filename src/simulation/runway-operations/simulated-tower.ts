import { createRunwayTraffic, runwayMargin } from './runway-traffic.ts';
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
  const { conflicts, secondsToLanding, blocker } = createRunwayTraffic(
    mission,
    geometry,
    reservation,
  );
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
      if (blocker(p, runway, planes, runwayMargin(p, crossing))) continue;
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
