import { createMissedApproachTransfer } from '../runway-operations/resequence.ts';
import { departurePaths } from './departure-paths.ts';
import { usesOpposingEdges } from '../../airports/ground-network.ts';
import { newEvaluation } from '../evaluation.ts';
import { occurrenceDay } from '../../scenarios/occurrences.ts';
import { refreshTraffic } from './continuous-traffic.ts';
import { createAdmissions } from './admission.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Aircraft, ControlMode, Point, Shift } from '../types.ts';
import { performanceFor } from '../../aircraft/performance.ts';
import { newRecording } from '../replay/recording.ts';
import {
  GATE_WAIT,
  GLIDESLOPE,
  MIN_SEPARATION,
  PUSHBACK_SPEED,
  SURFACE_SPACING,
} from '../movement/aircraft-dynamics.ts';
import { onGround, pathNearPoints, pathsConflict } from './spacing.ts';
import { taxiCrossingActivity, taxiTraffic } from './recommendations.ts';
import {
  aircraftSnapshot,
  type AircraftSnapshot,
} from '../movement/snapshot.ts';

// Only reserve pavement an arrival can reach before the departing aircraft
// has pushed and cleared the merge. A full inbound route can span kilometres.
function pushbackApproach(p: Aircraft, inbound: Point[], length: number) {
  const seconds = GATE_WAIT + length / PUSHBACK_SPEED;
  let reach = seconds * p.motion.perf.taxi + SURFACE_SPACING;
  let { x, z } = p;
  const path: Point[] = [[x, z]];
  for (const point of inbound) {
    const dx = point[0] - x,
      dz = point[1] - z;
    const distance = Math.hypot(dx, dz);
    if (distance > reach) {
      path.push([x + (dx * reach) / distance, z + (dz * reach) / distance]);
      break;
    }
    reach -= distance;
    path.push(point);
    [x, z] = point;
  }
  return path;
}

export function createTraffic(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const { airport, fleet, seeds: source } = mission;
  const { directions, taxi } = airport;
  const { lane, localToWorld, departureEntry, departureEntries, tracedFeed } =
    geometry;
  const groundDepartures = departurePaths(mission, geometry);
  const activeRunway = taxiCrossingActivity(mission);

  function sync(p: Aircraft) {
    const r = lane(p.rwy),
      q = p.motion;
    p.x = r.x + r.ux * q.x - r.uz * q.z;
    p.z = r.z + r.uz * q.x + r.ux * q.z;
    p.y = q.y;
    p.heading = q.heading + Math.atan2(r.uz, r.ux);
    p.spd = q.spd;
    p.groundSpeed = q.groundSpeed;
  }
  const strip = (id: string, rwy: string, due: number) => {
    const f = fleet[id];
    return {
      ...f,
      id,
      rwy,
      due,
      ...(mission.firstDays
        ? {
            scheduledOrder: (f.scheduledOrder ?? 0) + 86400 * occurrenceDay(id),
          }
        : {}),
      strip: [f.type, f.arrival ? f.from : f.to, rwy]
        .filter(Boolean)
        .join(' · '),
    };
  };
  function initialControl(
    arrival: boolean,
    ground: boolean,
    atGate: boolean,
  ): Pick<Aircraft, 'phase' | 'controller'> {
    if (arrival) return { phase: 'final', controller: 'tower' };
    if (atGate) return { phase: 'gate', controller: 'ramp' };
    if (ground) return { phase: 'taxiIn', controller: 'ground' };
    return { phase: 'holding', controller: 'tower' };
  }

  function departurePlacement(
    r: ReturnType<typeof lane>,
    slot: number,
    ground: ReturnType<typeof groundDepartures.get>,
  ) {
    const entry = ground?.entry ?? departureEntries(r.rwy)[0];
    const trace = departureEntry(r.rwy, entry);
    const position = ground?.parkedAt ??
      trace?.queue[slot] ??
      trace?.feed.at(-1) ?? [r.entry, r.side * taxi.hold];
    const next =
      ground?.reverse[0] ??
      ground?.legs[0].points[0] ??
      (slot >= 0 ? (trace?.queue[slot - 1] ?? trace?.feed[0]) : trace?.line[0]);
    return { position, next, entry, slot: trace ? slot : undefined };
  }

  function plane(
    id: string,
    rwy: string,
    due: number,
    slot = -1,
    spawnedAt = due,
    manualGround = false,
    taxiRoute?: string,
  ): Aircraft {
    const f = fleet[id],
      r = lane(rwy),
      distance = mission.checkIn,
      ground = groundDepartures.get(id, taxiRoute);
    const perf = performanceFor(f.type, mission.approach);
    const atGate = !!ground?.reverse.length;
    const departure = f.arrival
      ? undefined
      : departurePlacement(r, slot, ground);
    const [x, z] = departure?.position ?? [r.threshold + distance, 0];
    const next = departure?.next;
    const p: Aircraft = {
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      spd: 0,
      groundSpeed: 0,
      ...initialControl(!!f.arrival, !!ground, atGate),
      pushbackAt: atGate ? spawnedAt + GATE_WAIT : undefined,
      ...strip(id, rwy, due),
      airframe: f.airframe ?? mission.airframes.get(id),
      taxiRoute,
      clear: null,
      departureEntry: departure?.entry,
      departureSlot: departure?.slot,
      ...(f.arrival || ground ? {} : { departureHoldAt: spawnedAt }),
      motion: {
        x,
        z,
        y: f.arrival ? distance * GLIDESLOPE : 0,
        heading: next
          ? Math.atan2(next[1] - z, next[0] - x) + (atGate ? Math.PI : 0)
          : directions[rwy].taxiIn
            ? (-r.side * Math.PI) / 2
            : Math.PI,
        spd: f.arrival ? perf.approach : 0,
        groundSpeed: 0,
        route: [],
        perf,
      },
    };
    if (manualGround) p.manualGround = true;
    if (p.phase === 'taxiIn') beginDepartureTaxi(p);
    sync(p);
    return p;
  }
  function fresh(controlMode?: ControlMode, seed?: number): Shift {
    const shift: Shift = {
      airport: airport.code,
      mode: mission.id,
      recording: newRecording(mission.id),
      t: 0,
      shiftDuration: mission.duration,
      rollingBoard: mission.rollingBoard,
      scheduleDate: mission.date,
      clockStart: mission.start,
      schedule: mission.firstDays ? [] : source.map((x) => strip(...x)),
      planes: {},
      queue: mission.firstDays ? [] : source,
      events: [],
      score: 0,
      evaluation: newEvaluation(),
      moved: 0,
      conflicts: 0,
      activeConflict: false,
      finished: false,
      total: source.length,
    };
    seed = mission.assignment?.seed ?? seed;
    if (seed !== undefined) shift.recording.seed = seed;
    if (controlMode !== undefined) {
      shift.controlMode = controlMode;
      shift.recording.controlMode = controlMode;
    }
    if (mission.firstDays)
      shift.continuous = { cursor: 0, refresh: 0, offset: 0, correction: 0 };
    admitTraffic(shift);
    return shift;
  }
  const admitDue = createAdmissions();
  function prepareUntracedDeparture(
    p: Aircraft,
    r: ReturnType<typeof lane>,
    waiting: Aircraft[],
  ) {
    if (directions[p.rwy].taxiIn) {
      p.phase = 'taxiIn';
      if (p.departureSlot !== undefined)
        p.motion.route = tracedFeed(r, p.departureSlot, p.departureEntry);
      else {
        p.motion.z =
          r.side *
          Math.max(
            taxi.queue,
            ...waiting.map((o) => Math.abs(o.motion.z) + 100),
          );
        p.motion.route = [[r.entry, taxi.hold * r.side]];
        sync(p);
      }
    }
    if (p.manualGround) {
      p.controller = 'ground';
      p.groundRequest = p.phase === 'taxiIn' ? 'taxi' : 'tower';
    }
  }

  function admitTraffic(s: Shift) {
    if (s.continuous) refreshTraffic(s, mission, strip);
    const checkIns: Aircraft[] = [];
    const manualGround =
      s.controlMode === 'ground' || s.controlMode === 'combined';
    if (!s.queue.length) return checkIns;
    let beforeAdmissions: Aircraft[] | undefined;
    let snapshot: AircraftSnapshot[] | undefined;
    s.queue = admitDue(s.queue, s.t, (seed) => {
      const [id, rwy] = seed;
      if (fleet[id].arrival) {
        const p = plane(...seed, -1, seed[2], manualGround);
        if (s.planes[id]?.missedApproach) p.returning = true;
        s.planes[id] = p;
        checkIns.push(p);
        return false;
      }
      const aircraft = (beforeAdmissions ??= Object.values(s.planes));
      if (groundDepartures.has(id)) {
        // Admissions retry each tick. Rank once an aircraft can leave its stand.
        if (groundStartBlocked(s.planes, id, manualGround)) return true;
        const taxiRoute = manualGround
          ? undefined
          : groundDepartures.recommend(
              id,
              () =>
                taxiTraffic(
                  id,
                  (snapshot ??= aircraft
                    .filter(onGround)
                    .map(aircraftSnapshot)),
                  geometry,
                ),
              activeRunway,
            );
        const route =
          taxiRoute !== undefined &&
          !groundStartBlocked(s.planes, id, false, taxiRoute)
            ? taxiRoute
            : undefined;
        const p = plane(...seed, -1, s.t, manualGround, route);
        s.planes[id] = p;
        if (p.groundRequest) checkIns.push(p);
        return false;
      }
      const r = lane(rwy),
        movesToHold = directions[rwy].taxiIn,
        entry = departureEntries(rwy)[0],
        departure = departureEntry(rwy, entry);
      const waiting = Object.values(s.planes).filter(
        (o) =>
          o.rwy === rwy &&
          o.departureEntry === entry &&
          ['holding', 'taxiIn', 'turning'].includes(o.phase),
      );
      const slot = departure
        ? Math.max(
            movesToHold ? -1 : -2,
            ...waiting.map((o) => o.departureSlot ?? -1),
          ) + 1
        : -1;
      if (departure && slot >= departure.queue.length) return true;
      // A single untraced hold has no queue geometry beyond its stop line.
      if (!departure && !movesToHold && waiting.length) return true;
      const p = plane(...seed, slot, seed[2], manualGround);
      prepareUntracedDeparture(p, r, waiting);
      if (
        Object.values(s.planes).some(
          (o) =>
            onGround(o) && Math.hypot(o.x - p.x, o.z - p.z) < MIN_SEPARATION,
        )
      )
        return true;
      s.planes[p.id] = p;
      if (p.groundRequest || p.phase !== 'taxiIn') checkIns.push(p);
      return false;
    });
    return checkIns;
  }
  // Reserve a gate's pushback merge before spawning. Position-only checks let
  // an approaching taxi aircraft and a newly pushing aircraft stop each other
  // indefinitely where their paths meet. Test the actual remaining taxi leg,
  // not the assigned runway or airport-specific stand names.
  function groundStartBlocked(
    planes: Shift['planes'],
    id: string,
    manualGround: boolean,
    taxiRoute?: string,
  ) {
    const route = groundDepartures.get(id, taxiRoute);
    if (!route) return false;
    const choices = manualGround ? groundDepartures.choices(id) : [route];
    const stand = fleet[id].departureStand;
    return Object.values(planes).some((p) => {
      if (!onGround(p)) return false;
      const pushing = p.phase === 'gate' || p.phase === 'pushing';
      if (
        (stand && fleet[p.id]?.departureStand === stand && pushing) ||
        route.spawnArea.some(
          ([x, z]) => Math.hypot(p.x - x, p.z - z) < SURFACE_SPACING,
        )
      )
        return true;
      if (!stand) return false;
      // An aircraft already admitted to the apron has priority over new
      // pushbacks that would obstruct its remaining taxi leg.
      const r = lane(p.rwy);
      if (p.arrivalTaxi) {
        const inbound = p.motion.route.map((point) => localToWorld(r, point));
        if (
          choices.some(({ firstTaxiPath }) =>
            usesOpposingEdges(inbound, firstTaxiPath),
          )
        )
          return true;
        return pathsConflict(
          pushbackApproach(p, inbound, route.pushbackLength),
          route.spawnArea,
        );
      }
      const otherRoute = groundDepartures.get(p.id, p.taxiRoute);
      if ((pushing || (!p.arrival && p.groundRequest === 'taxi')) && otherRoute)
        return (
          (p.manualGround ? groundDepartures.choices(p.id) : [otherRoute]).some(
            ({ firstTaxiPath }) =>
              pathNearPoints(firstTaxiPath, route.spawnArea),
          ) ||
          choices.some(({ firstTaxiPath }) =>
            pathNearPoints(firstTaxiPath, otherRoute.spawnArea),
          )
        );
      if (['taxiIn', 'crossing', 'taxi', 'exiting'].includes(p.phase))
        return pathNearPoints(
          [
            [p.x, p.z],
            ...p.motion.route.map((point) => localToWorld(r, point)),
          ],
          route.spawnArea,
        );
      return false;
    });
  }
  function continueGroundTaxi(p: Aircraft, index: number) {
    const leg = groundDepartures.get(p.id, p.taxiRoute)?.legs[index];
    if (!leg) return false;
    p.controller = 'ground';
    p.groundLeg = index;
    p.phase = leg.runway ? 'holdingCross' : 'taxiIn';
    if (!leg.runway) p.motion.route = [...leg.points];
    return true;
  }
  function beginDepartureTaxi(p: Aircraft) {
    if (p.manualGround) p.groundRequest = 'taxi';
    else continueGroundTaxi(p, 0);
  }

  return {
    fresh,
    admitTraffic,
    transferMissed: createMissedApproachTransfer(mission, geometry),
    continueGroundTaxi,
    groundDepartures,
    activeRunway,
    sync,
  };
}
