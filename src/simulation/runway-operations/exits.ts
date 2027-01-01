import { createApronAccess } from '../ground/apron-access.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Aircraft } from '../types.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import { aircraftOrder } from '../movement/snapshot.ts';
import {
  groundTurnSpeed,
  stoppingSpeed,
  SURFACE_SPACING,
} from '../movement/aircraft-dynamics.ts';

export type RunwayExit = ReturnType<
  ReturnType<typeof createAirportGeometry>['arrivalExits']
>[number];
export type ExitDecision = { route: RunwayExit; open: boolean };
type ExitMotion = Pick<AircraftSnapshot['motion'], 'x' | 'spd' | 'perf'>;

export const EXIT_SPEED_TOLERANCE = 0.15;

export const onExitTaxiway = (p: Pick<Aircraft, 'arrival' | 'phase'>) =>
  !!p.arrival &&
  ['exiting', 'vacated', 'holdingCross', 'crossing', 'taxi'].includes(p.phase);
export function exitSpeed(q: ExitMotion, route: RunwayExit) {
  const [x, z] = route.exit[0];
  const next = route.exit.find(([u, v]) => u !== x || v !== z) ?? [x, z];
  return groundTurnSpeed(q.perf.exitSpeed, -1, 0, next[0] - x, next[1] - z);
}
export function canMakeExit(q: ExitMotion, route: RunwayExit) {
  const distance = q.x - route.exit[0][0];
  return (
    distance >= 0 &&
    q.spd <=
      stoppingSpeed(
        q.perf.brake,
        distance,
        exitSpeed(q, route) + EXIT_SPEED_TOLERANCE,
      )
  );
}

export function createRunwayExits(
  geometry: ReturnType<typeof createAirportGeometry>,
  runways: readonly string[],
) {
  const { lane, localToWorld, tracedExits, arrivalExits } = geometry;
  const exits = new Map(runways.map((rwy) => [rwy, arrivalExits(rwy)]));
  const usedExit = (p: Pick<Aircraft, 'rwy' | 'exitName' | 'runwayExit'>) =>
    exits
      .get(p.rwy)
      ?.find((route) =>
        p.exitName
          ? route.name === p.exitName
          : route.exit[0][0] === p.runwayExit,
      );
  const { blockedArrival, crossingBlocked, taxiBlocked } = createApronAccess(
    geometry,
    usedExit,
  );
  const arrivalLeg = (p: Aircraft) =>
    usedExit(p)?.crossings[p.arrivalCrossingIndex ?? 0];
  const namedExit = (p: Aircraft, name: string) =>
    tracedExits[p.rwy].find((route) => route.name === name);
  const feasibleExits = (runway: string, motion: ExitMotion) =>
    (exits.get(runway) ?? []).filter((route) => canMakeExit(motion, route));

  // In runway coordinates arrivals travel toward decreasing x, so negative
  // lateral displacement is to the pilot's right, independent of heading.
  function directionalExit(
    p: Aircraft,
    side: 'left' | 'right',
    next: boolean,
    name?: string,
  ) {
    if (!p.arrival || p.controller !== 'tower' || p.arrivalCrossingIndex)
      return;
    const committed = ['exiting', 'vacated', 'holdingCross'].includes(p.phase)
      ? usedExit(p)
      : undefined;
    const routes = committed
      ? [committed]
      : p.phase === 'rolling'
        ? feasibleExits(p.rwy, p.motion)
        : [];
    const choices = routes
      .filter((route) => {
        if (!next && name !== undefined && route.name !== name) return false;
        const offset = route.exit.find(([, z]) => Math.abs(z) > 1)?.[1];
        return offset !== undefined && (offset < 0 ? 'right' : 'left') === side;
      })
      .sort((a, b) => b.exit[0][0] - a.exit[0][0]);
    const [first, second] = choices;
    if (!first || (second && (!next || first.exit[0][0] === second.exit[0][0])))
      return;
    if (name !== undefined && first.name !== name) return;
    if (first.name) return first.name;
    // Unnamed fallback turnoffs can only be delegated when all turn the same way.
    if (!committed && choices.length === routes.length) return 'when able';
  }

  const exitResource = (route: RunwayExit) => route.resource ?? route;
  function allocateExits(planes: readonly AircraftSnapshot[]) {
    const requests = planes.flatMap((p) => {
      if (!p.arrival || p.phase !== 'rolling') return [];
      const feasible = feasibleExits(p.rwy, p.motion);
      if (!feasible.length) return [];
      const requested = feasible.find(
        ({ name }) => name && name === p.requestedExit,
      );
      const preferred = requested ?? feasible[0];
      return [
        {
          p,
          requested: !!requested,
          preferred,
          options: requested ? [requested] : feasible,
          distance: p.motion.x - preferred.exit[0][0],
        },
      ];
    });
    const decisions = new Map<string, ExitDecision>();
    if (!requests.length) return decisions;
    // Release the exit once the aircraft joins the apron network. Taxi spacing
    // still applies for the rest of the trip to its stand.
    const taxiing = planes.filter(
      (p) =>
        onExitTaxiway(p) &&
        (!p.arrivalTaxi || p.motion.route.length > p.arrivalTaxi.afterExit),
    );
    const occupied = new Map<string | RunwayExit, RunwayExit | null>();
    for (const p of taxiing) {
      const route = usedExit(p);
      if (!route) continue;
      const resource = exitResource(route);
      const previous = occupied.get(resource);
      occupied.set(
        resource,
        previous === undefined || previous === route ? route : null,
      );
    }
    // A named instruction precedes an automatic choice, then the aircraft
    // nearest its intended turnoff goes first.
    requests.sort(
      (a, b) =>
        Number(b.requested) - Number(a.requested) ||
        a.distance - b.distance ||
        aircraftOrder(a.p, b.p),
    );
    const granted = new Set<string | RunwayExit>();
    for (const { p, preferred, options } of requests) {
      const r = lane(p.rwy);
      const entranceClear = (route: RunwayExit) => {
        if (granted.has(exitResource(route))) return false;
        if (!route.crossings.length && blockedArrival(p, route, planes))
          return false;
        const [wx, wz] = localToWorld(r, route.exit[0]);
        return !taxiing.some(
          (o) => Math.hypot(o.x - wx, o.z - wz) < SURFACE_SPACING,
        );
      };
      const empty = options.find(
        (route) => !occupied.has(exitResource(route)) && entranceClear(route),
      );
      // An occupied resource can take a follower on the same traced route.
      // Distinct routes on a shared resource can meet downstream of the turnoff.
      const follows =
        !empty &&
        occupied.get(exitResource(preferred)) === preferred &&
        entranceClear(preferred);
      const route = empty ?? (follows ? preferred : undefined);
      if (route) granted.add(exitResource(route));
      decisions.set(p.id, { route: route ?? preferred, open: !!route });
    }
    return decisions;
  }

  return {
    crossingBlocked,
    taxiBlocked,
    usedExit,
    arrivalLeg,
    namedExit,
    feasibleExits,
    directionalExit,
    allocateExits,
  };
}
