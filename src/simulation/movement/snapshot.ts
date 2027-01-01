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
    | 'taxiReadyAt'
    | 'taxiHeld'
    | 'taxiwayHold'
    | 'trafficSequence'
    | 'taxiRoute'
    | 'departureEntry'
    | 'manualGround'
    | 'controller'
    | 'crossingRequest'
    | 'nextCrossingRunway'
    | 'phase'
    | 'pushbackAt'
    | 'pushbackHeld'
    | 'x'
    | 'y'
    | 'z'
    | 'requestedExit'
    | 'exitName'
    | 'runwayExit'
  > & {
    motion: Readonly<
      Pick<Motion, 'x' | 'y' | 'z' | 'spd' | 'groundSpeed'> & {
        perf: Readonly<Pick<Motion['perf'], 'brake' | 'exitSpeed' | 'taxi'>>;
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
    taxiReadyAt: p.taxiReadyAt,
    taxiHeld: p.taxiHeld,
    taxiwayHold: p.taxiwayHold,
    trafficSequence: p.trafficSequence,
    taxiRoute: p.taxiRoute,
    departureEntry: p.departureEntry,
    manualGround: p.manualGround,
    controller: p.controller,
    crossingRequest: p.crossingRequest,
    nextCrossingRunway: p.nextCrossingRunway,
    phase,
    pushbackAt: p.pushbackAt,
    pushbackHeld: p.pushbackHeld,
    x,
    y: p.y,
    z,
    requestedExit,
    exitName,
    runwayExit,
    motion: {
      x: q.x,
      y: q.y,
      z: q.z,
      spd: q.spd,
      groundSpeed: q.groundSpeed,
      perf: {
        brake: q.perf.brake,
        exitSpeed: q.perf.exitSpeed,
        taxi: q.perf.taxi,
      },
      route: [...q.route],
    },
  };
}
