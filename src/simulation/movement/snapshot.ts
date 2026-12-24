import type { Aircraft, Motion, Point } from '../types.ts';

export type AircraftSnapshot = Readonly<
  Pick<
    Aircraft,
    | 'id'
    | 'rwy'
    | 'arrival'
    | 'arrivalStand'
    | 'arrivalTaxi'
    | 'arrivalCrossingIndex'
    | 'groundRequest'
    | 'taxiHeld'
    | 'taxiRoute'
    | 'manualGround'
    | 'controller'
    | 'crossingRequest'
    | 'nextCrossingRunway'
    | 'phase'
    | 'x'
    | 'y'
    | 'z'
    | 'requestedExit'
    | 'exitName'
    | 'runwayExit'
  > & {
    motion: Readonly<
      Pick<Motion, 'x' | 'y' | 'spd'> & {
        perf: Readonly<Pick<Motion['perf'], 'brake' | 'exitSpeed'>>;
        route: readonly Point[];
      }
    >;
  }
>;

// Departure takes the frequency before the climb leaves the simulation.
export function hasLivePosition(p: Pick<Aircraft, 'phase' | 'y'>) {
  return p.phase !== 'parked' && (p.phase !== 'departed' || p.y < 1500);
}

export const aircraftOrder = (
  a: Pick<Aircraft, 'id'>,
  b: Pick<Aircraft, 'id'>,
) => (a.id < b.id ? -1 : Number(a.id > b.id));

export function aircraftSnapshot(p: Aircraft): AircraftSnapshot {
  const { id, rwy, arrival, phase, x, z, requestedExit, exitName, runwayExit } =
    p;
  const q = p.motion;
  return {
    id,
    rwy,
    arrival,
    arrivalStand: p.arrivalStand,
    arrivalTaxi: p.arrivalTaxi,
    arrivalCrossingIndex: p.arrivalCrossingIndex,
    groundRequest: p.groundRequest,
    taxiHeld: p.taxiHeld,
    taxiRoute: p.taxiRoute,
    manualGround: p.manualGround,
    controller: p.controller,
    crossingRequest: p.crossingRequest,
    nextCrossingRunway: p.nextCrossingRunway,
    phase,
    x,
    y: p.y,
    z,
    requestedExit,
    exitName,
    runwayExit,
    motion: {
      x: q.x,
      y: q.y,
      spd: q.spd,
      perf: { brake: q.perf.brake, exitSpeed: q.perf.exitSpeed },
      route: [...q.route],
    },
  };
}
