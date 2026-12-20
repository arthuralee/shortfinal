import type {
  Aircraft,
  CommandResult,
  ParsedClearance,
  Point,
  Shift,
  SurfaceAction,
  TrafficSeed,
} from './types.ts';

import type { Mission } from './scenario.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import { airframeFor } from './fleet.ts';
import { runwayAliases } from './runways.ts';
import { parseSurface } from './surface-clearance.ts';
import {
  advanceAircraft,
  GATE_WAIT,
  PUSHBACK_SPEED,
  resolveMotionTransitions,
  stoppingSpeed,
  TAXI_SPEED,
} from './aircraft-dynamics.ts';
import { pilotMessage } from '../radio/pilot-radio.ts';
import type { PilotDialogue, PilotSituation } from '../radio/types.ts';
import {
  parse as sharedParse,
  resolveRadioCorrection,
  normalizeTowerAddress,
  radioAddress,
} from './phraseology.ts';

export function createTower(mission: Mission) {
  const { airport, active, fleet, seeds: source, approach: APPROACH } = mission;
  const { directions, taxi } = airport;
  const {
    lane,
    localToWorld,
    worldToLocal,
    tracedExits,
    tracedFeed,
    lineEntry,
    arrivalExits,
    protectedArea,
    onRunway,
    samePavement,
    taxiPaths,
  } = createAirportGeometry(airport);
  const TURN = 14,
    HEIGHT = 0.052;
  const SURFACE_SPACING = 80;
  const LINEUP_SPEED = 9;
  const TAKEOFF_SPEED = 92;
  const RUNWAY_CLEAR_HEIGHT = 17;
  const MIN_SEPARATION = 45;
  const SHORT_FINAL_CHECK = 330;
  const takeoffControl = (q: Aircraft['motion']) => ({
    mode: 'accelerate',
    speed: TAKEOFF_SPEED,
    acceleration: q.perf.takeoffAccel,
    climbAbove: q.perf.rotation,
    climb: q.perf.climb,
  });
  const groundDepartures = new Map(
    [...mission.groundRoutes].map(([id, paths]) => {
      const r = lane(mission.assignments.get(id));
      const start = paths.pushback[0] ?? paths.taxi[0];
      const parkedAt = worldToLocal(r, start);
      const reverse = paths.pushback.slice(1).map((p) => worldToLocal(r, p));
      const taxi = paths.taxi.map((p) => worldToLocal(r, p));
      const legs: { points: Point[]; runway?: string }[] = [];
      let last = 0;
      for (const crossing of paths.crossings) {
        legs.push({ points: taxi.slice(last + 1, crossing.from + 1) });
        legs.push({
          points: taxi.slice(crossing.from + 1, crossing.to + 1),
          runway: crossing.runway,
        });
        last = crossing.to;
      }
      legs.push({ points: taxi.slice(last + 1) });
      const spawnArea = paths.pushback.length ? paths.pushback : [start];
      return [id, { spawnArea, parkedAt, reverse, legs }] as const;
    }),
  );
  const monitoredRunways = new Map(
    [
      ...active,
      ...[...mission.arrivalCrossings.values()].flat(2),
      ...[...mission.groundRoutes.values()].flatMap((route) =>
        route.crossings.map((crossing) => crossing.runway),
      ),
    ].map((runway) => [directions[runway].pavement, protectedArea(runway)]),
  );
  const exits = new Map(
    Object.keys(directions).map((rwy) => [rwy, arrivalExits(rwy)]),
  );
  const usedExit = (p: Aircraft) =>
    exits
      .get(p.rwy)
      .find((route) =>
        p.exitName
          ? route.name === p.exitName
          : route.exit[0][0] === p.runwayExit,
      );
  const arrivalLeg = (p: Aircraft) =>
    usedExit(p)?.crossings[p.arrivalCrossingIndex ?? 0];
  const exitAhead = (p: Aircraft, name?: string) =>
    tracedExits[p.rwy].find(
      (route) =>
        (!name || route.name === name) && route.exit[0][0] <= p.motion.x,
    );
  const onExitTaxiway = (p: Aircraft) =>
    p.arrival &&
    ['exiting', 'vacated', 'holdingCross', 'crossing', 'taxi'].includes(
      p.phase,
    );
  function canMakeExit(p: Aircraft, x: number) {
    const q = p.motion;
    return (
      x <= q.x &&
      q.spd ** 2 <= (TURN + 0.15) ** 2 + 2 * q.perf.brake * (q.x - x)
    );
  }
  function exitOpen(
    p: Aircraft,
    planes: Aircraft[],
    r: ReturnType<typeof lane>,
    x: number,
  ) {
    const [wx, wz] = localToWorld(r, [x, 0]);
    return !planes.some(
      (o) =>
        o !== p &&
        onExitTaxiway(o) &&
        Math.hypot(o.x - wx, o.z - wz) < SURFACE_SPACING,
    );
  }
  function exitInUse(
    p: Aircraft,
    o: Aircraft,
    route: ReturnType<typeof arrivalExits>[number],
  ) {
    if (o === p || !o.arrival || (o.phase !== 'rolling' && !onExitTaxiway(o)))
      return false;
    const planned =
      o.phase === 'rolling' && o.requestedExit && exitAhead(o, o.requestedExit);
    const other = planned || usedExit(o);
    return (
      other &&
      (other === route || (route.resource && other.resource === route.resource))
    );
  }
  function chooseExit(
    p: Aircraft,
    planes: Aircraft[],
    r: ReturnType<typeof lane>,
  ) {
    const choices = exits.get(p.rwy);
    const ahead = choices.filter((route) => route.exit[0][0] <= p.motion.x);
    const requested =
      p.requestedExit && ahead.find((route) => route.name === p.requestedExit);
    if (requested) return requested;
    return (
      ahead.find((route, index) => {
        const x = route.exit[0][0];
        return (
          (index === 0 || canMakeExit(p, x)) &&
          exitOpen(p, planes, r, x) &&
          !planes.some((o) => exitInUse(p, o, route))
        );
      }) ?? ahead[0]
    );
  }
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
      strip: [f.type, f.arrival ? f.from : f.to, rwy]
        .filter(Boolean)
        .join(' · '),
    };
  };
  function plane(
    id: string,
    rwy: string,
    due: number,
    slot = -1,
    spawnedAt = due,
  ): Aircraft {
    const f = fleet[id],
      r = lane(rwy),
      distance = mission.checkIn,
      departure = r.routes?.entry,
      ground = groundDepartures.get(id);
    const airframe = f.airframe ?? airframeFor(f.type);
    const atGate = !!ground?.reverse.length;
    const [x, z] =
      ground?.parkedAt ??
      (f.arrival
        ? [r.threshold + distance, 0]
        : (departure?.queue[slot] ??
          departure?.feed.at(-1) ?? [r.entry, r.side * taxi.hold]));
    const next =
      ground?.reverse[0] ??
      ground?.legs[0].points[0] ??
      (slot >= 0
        ? (departure?.queue[slot - 1] ?? departure?.feed[0])
        : departure?.line[0]);
    const perf = {
      approach: APPROACH,
      rotation: airframe === 'narrow' ? 71 : 77,
      takeoffAccel: 3.3,
      brake: 1.9,
      taxi: TAXI_SPEED,
      climb: 9,
    };
    const p: Aircraft = {
      id,
      rwy,
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      spd: 0,
      groundSpeed: 0,
      kind: f.arrival ? 'landing' : 'departure',
      phase: f.arrival
        ? 'final'
        : atGate
          ? 'gate'
          : ground
            ? 'taxiIn'
            : 'holding',
      controller: ground ? 'ground' : 'tower',
      pushbackAt: atGate ? spawnedAt + GATE_WAIT : undefined,
      ...strip(id, rwy, due),
      airframe,
      clear: null,
      departureSlot: departure && !f.arrival ? slot : undefined,
      motion: {
        x,
        z,
        y: f.arrival ? distance * HEIGHT : 0,
        heading:
          !f.arrival && next
            ? Math.atan2(next[1] - z, next[0] - x) + (atGate ? Math.PI : 0)
            : directions[rwy].taxiIn
              ? (-r.side * Math.PI) / 2
              : Math.PI,
        spd: f.arrival ? APPROACH : 0,
        groundSpeed: 0,
        route: [],
        perf,
      },
    };
    if (ground && !atGate) continueGroundTaxi(p, 0);
    sync(p);
    return p;
  }
  function fresh(): Shift {
    const planes: Shift['planes'] = {};
    const queue: TrafficSeed[] = [];
    for (const seed of source) {
      const [id, , due] = seed;
      if (due || groundStartBlocked(planes, id)) queue.push(seed);
      else planes[id] = plane(...seed);
    }
    return {
      airport: airport.code,
      mode: mission.id,
      t: 0,
      shiftDuration: mission.duration,
      rollingBoard: mission.rollingBoard,
      scheduleDate: mission.date,
      clockStart: mission.start,
      schedule: source.map((x) => strip(...x)),
      planes,
      queue,
      events: [],
      score: 0,
      moved: 0,
      conflicts: 0,
      activeConflict: false,
      finished: false,
      total: source.length,
    };
  }
  // Reserve a gate's pushback merge before spawning. Position-only checks let
  // an approaching taxi aircraft and a newly pushing aircraft stop each other
  // indefinitely where their paths meet. Test the actual remaining taxi leg,
  // not the assigned runway or airport-specific stand names.
  function pathNearPoints(path: Point[], points: Point[]) {
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1];
      const [bx, bz] = path[i];
      const dx = bx - ax,
        dz = bz - az;
      const lengthSquared = dx * dx + dz * dz;
      if (
        points.some(([x, z]) => {
          const t = lengthSquared
            ? Math.max(
                0,
                Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared),
              )
            : 0;
          return Math.hypot(x - ax - t * dx, z - az - t * dz) < SURFACE_SPACING;
        })
      )
        return true;
    }
    return false;
  }
  function firstTaxiPath(id: string): Point[] {
    const route = groundDepartures.get(id);
    const r = lane(mission.assignments.get(id));
    return [
      route.spawnArea.at(-1),
      ...route.legs[0].points.map((p) => localToWorld(r, p)),
    ];
  }
  function groundStartBlocked(planes: Shift['planes'], id: string) {
    const route = groundDepartures.get(id);
    if (!route) return false;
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
      const otherRoute = groundDepartures.get(p.id);
      if (pushing && otherRoute)
        return (
          pathNearPoints(firstTaxiPath(p.id), route.spawnArea) ||
          pathNearPoints(firstTaxiPath(id), otherRoute.spawnArea)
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
    const leg = groundDepartures.get(p.id)?.legs[index];
    if (!leg) return false;
    p.groundLeg = index;
    p.phase = leg.runway ? 'holdingCross' : 'taxiIn';
    if (!leg.runway) p.motion.route = [...leg.points];
    return true;
  }
  const crossingTarget = (p: Aircraft) =>
    p.holdShortRunway ?? p.nextCrossingRunway;
  function shouldReportHold(p: Aircraft, runway: string) {
    const alreadyReadBack = p.acknowledgedHold === runway;
    delete p.acknowledgedHold;
    return !alreadyReadBack;
  }
  const info = (s: Shift, text: string, id?: string, kind = 'info') =>
    s.events.push({ kind, text, t: s.t, id });
  function radioCue(
    s: Shift,
    p: Aircraft,
    key: string,
    kind = 'request',
    cause?: string,
    rwy = p.rwy,
    holdRunway?: string,
  ) {
    const m = pilotMessage(p.id, key, cause, rwy, mission, holdRunway);
    if (m) s.events.push({ ...m, kind, t: s.t });
    return m;
  }
  function activate(s: Shift) {
    info(s, mission.intro);
    for (const p of Object.values(s.planes))
      if (p.controller === 'tower')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
  }
  function available(p) {
    if (!p || p.controller === 'ground' || p.groundHandoff) return [];
    if (p.holdShortRunway) return ['cross', 'hold'];
    return (
      {
        final: p.clear === 'land' ? ['around'] : ['land', 'continue', 'around'],
        holding: ['lineup', 'takeoff', 'hold'],
        lined: ['takeoff'],
        vacated: p.nextCrossingRunway
          ? ['handoffGround', 'cross']
          : ['handoffGround'],
        holdingCross: ['cross', 'handoffGround'],
        airborne: p.arrival ? [] : ['handoff'],
        goaround: p.arrival && p.motion.y >= 17 ? ['handoff'] : [],
      }[p.phase] || []
    );
  }
  function physicallyOccupies(p: Aircraft, runway: string) {
    return (
      p.y <= RUNWAY_CLEAR_HEIGHT &&
      !['final', 'goaround'].includes(p.phase) &&
      onRunway(protectedArea(runway), [p.x, p.z])
    );
  }
  function reserves(p: Aircraft, runway: string) {
    if (p.crossingRunway && samePavement(p.crossingRunway, runway)) return true;
    return (
      samePavement(p.rwy, runway) &&
      ['turning', 'lined', 'rolling', 'runwaystop'].includes(p.phase)
    );
  }
  const reservation = (p: Aircraft, runway: string) =>
    reserves(p, runway) || physicallyOccupies(p, runway);
  const occupied = (s: Shift, rwy: string) =>
    Object.values(s.planes).some((p) => reservation(p, rwy));
  function pilotSituation(p: Aircraft): PilotSituation | null {
    if (
      p?.controller !== 'tower' ||
      p.groundHandoff ||
      ['departed', 'resequence', 'parked'].includes(p.phase)
    )
      return null;
    const nextExit =
      p.phase === 'rolling' && p.arrival
        ? tracedExits[p.rwy].find(
            (route) => route.name && canMakeExit(p, route.exit[0][0]),
          )?.name
        : null;
    return {
      phase: p.phase,
      clearance: p.clear,
      altitudeAgl: Math.max(0, Math.round(p.y * 3.281)),
      speedKnots: Math.max(0, Math.round(p.spd * 1.944)),
      onRunway: p.crossingRunway ?? (reservation(p, p.rwy) ? p.rwy : null),
      holdingShort: p.holdShortRunway ?? (p.phase === 'holding' ? p.rwy : null),
      nextExit: nextExit ?? null,
      exitTaxiway: onExitTaxiway(p) ? (p.exitName ?? null) : null,
      destination: p.to ?? null,
      distanceFinalNm:
        p.phase === 'final'
          ? Math.round(
              (Math.max(0, p.motion.x - lane(p.rwy).threshold) / 1852) * 10,
            ) / 10
          : null,
    };
  }
  const aliases = new Map(
    active.flatMap((id) =>
      runwayAliases(id).map((a) => [a.toLowerCase(), id] as const),
    ),
  );
  const runwayMention = new RegExp(
    '\\b(?:runway|rwy)\\s*(' +
      [...aliases.keys()].sort((a, b) => b.length - a.length).join('|') +
      ')\\b',
    'gi',
  );
  const address = [airport.city, airport.code];
  const departureNames = [
    airport.departure,
    ...(airport.departureAliases ?? []),
  ];
  const handoff = new RegExp(
    '\\b(contact|switch to) +(?:' + departureNames.join('|') + ')\\b',
    'gi',
  );
  const addressedPilot = (text: string, planes: Record<string, Aircraft>) =>
    radioAddress(normalizeTowerAddress(text, planes, address), planes);
  function parse(
    text: string,
    planes: Record<string, Aircraft>,
  ): ParsedClearance {
    const corrected = resolveRadioCorrection(
      normalizeTowerAddress(text, planes, address),
      planes,
    );
    if (corrected.error) return corrected;
    text = normalizeTowerAddress(corrected.text, planes, address);
    const surface = parseSurface(text, planes, airport.groundFrequency);
    if (surface) return surface;
    // Use the existing callsign grammar. Only substitute an explicit, valid local
    // slot for grammar reuse; the actual runway is validated before motion.
    const mentions = [...text.matchAll(runwayMention)];
    const runwayError = 'Say again runway. Use ' + active.join(', ') + '.';
    const normalized = text
      .replace(runwayMention, 'runway 27')
      .replace(handoff, '$1 departure');
    const c = sharedParse(normalized, planes, 'tower');
    if (c.error) return c;
    if (addressedPilot(text, planes) !== c.id)
      return { error: 'Say again, with the full callsign.' };
    if (/\b(?:runway|rwy)\b/i.test(text.replace(runwayMention, '')))
      return { error: runwayError };
    const p = planes[c.id];
    if (!p) return { error: 'Say again, with the full callsign.' };
    if (mentions.some(([, r]) => aliases.get(r.toLowerCase()) !== p.rwy)) {
      return { error: p.id + ' is assigned runway ' + p.rwy + '.' };
    }
    if (['land', 'lineup', 'takeoff'].includes(c.action) && !mentions.length)
      return { error: 'Say again with runway ' + p.rwy + '.' };
    return c;
  }
  function startGoAround(s, p, cause) {
    p.phase = 'goaround';
    p.clear = null;
    return radioCue(
      s,
      p,
      'goAround',
      cause === 'ordered' ? 'clearance' : 'request',
      cause,
    );
  }
  function transmit(
    s: Shift,
    text: string,
    parsed = parse(text, s.planes),
  ): CommandResult & {
    parsed: ParsedClearance;
    id?: string;
    dialogue?: PilotDialogue;
  } {
    if (parsed.error) {
      const id = parsed.dialogue
        ? addressedPilot(text, s.planes)
        : (parsed.id ?? addressedPilot(text, s.planes));
      const situation = pilotSituation(s.planes[id]);
      if (parsed.dialogue && situation)
        return { parsed, id, dialogue: { transmission: text, situation } };
      info(s, parsed.error, id, 'advisory');
      if (parsed.id && situation) radioCue(s, s.planes[parsed.id], 'again');
      return { parsed, id, error: parsed.error };
    }
    const { id } = parsed;
    const result = parsed.actions
      ? clearance(s, id, parsed.actions)
      : command(s, id, parsed.action, parsed.destination);
    if (result.error) info(s, result.error, id, 'advisory');
    return { parsed, id, ...result };
  }
  // Each action projects its destination and operational limits before any
  // movement or readback. The ordered plan is not keyed on command combinations.
  function clearance(
    s: Shift,
    id: string,
    actions: SurfaceAction[],
  ): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished || !Array.isArray(actions) || !actions.length)
      return { error: 'Unable in our current position.' };
    if (groundDepartures.has(p.id) && p.controller === 'ground')
      return { error: 'Aircraft is still with Ground.' };
    let plannedCrossings =
      usedExit(p)?.crossings.slice(p.arrivalCrossingIndex ?? 0) ?? [];
    let crossingLink = crossingTarget(p);
    let node = p.groundHandoff
      ? 'ground'
      : p.phase === 'holding'
        ? 'departureHold'
        : p.phase === 'rolling' && p.arrival
          ? 'rollout'
          : ['vacated', 'holdingCross'].includes(p.phase)
            ? crossingLink
              ? 'nearCrossing'
              : 'clear'
            : 'unavailable';
    let stop = null;
    let departureHold = p.rwy;
    for (const a of actions) {
      const unable = (text) => ({ error: text });
      if (stop)
        return unable(
          'Unable, the hold-short limit must be resolved before continuing.',
        );
      if (a.action === 'exit') {
        if (node !== 'rollout')
          return unable('Unable to exit from our current position.');
        if (a.exit && a.exit !== 'when able') {
          if (!tracedExits[p.rwy].some(({ name }) => name === a.exit))
            return unable(
              'Unable, that exit is not modeled for runway ' + p.rwy + '.',
            );
          plannedCrossings = exitAhead(p, a.exit)?.crossings ?? [];
        } else {
          const options = exits
            .get(p.rwy)
            .filter(({ exit }) => exit[0][0] <= p.motion.x);
          plannedCrossings = options[0]?.crossings ?? [];
          const routeKey = (crossings: typeof plannedCrossings) =>
            crossings.map(({ runway }) => runway).join('/');
          if (
            actions.some(
              ({ action }) => action === 'cross' || action === 'hold',
            ) &&
            options.some(
              ({ crossings }) =>
                routeKey(crossings) !== routeKey(plannedCrossings),
            )
          )
            return unable(
              'Say again with a taxiway for the crossing or hold instruction.',
            );
        }
        crossingLink = plannedCrossings[0]?.runway;
        node = crossingLink ? 'nearCrossing' : 'clear';
      } else if (a.action === 'cross') {
        if (node !== 'nearCrossing' || a.runway !== crossingLink)
          return unable(
            'Unable, no modeled crossing from our position to runway ' +
              a.runway +
              '.',
          );
        if (p.arrival) {
          plannedCrossings = plannedCrossings.slice(1);
          crossingLink = plannedCrossings[0]?.runway;
          node = crossingLink ? 'nearCrossing' : 'clear';
        } else {
          departureHold =
            groundDepartures.get(p.id)?.legs[p.groundLeg + 2]?.runway ?? p.rwy;
          node = 'departureHold';
        }
      } else if (a.action === 'hold') {
        const next =
          node === 'departureHold'
            ? departureHold
            : node === 'nearCrossing'
              ? crossingLink
              : null;
        if (!next || a.runway !== next)
          return unable(
            'Unable, no modeled hold point from our position for runway ' +
              a.runway +
              '.',
          );
        stop = next;
      } else if (a.action === 'handoffGround') {
        if (!p.arrival || !['nearCrossing', 'clear'].includes(node))
          return unable('Wait until the arrival is clear of the runway.');
        node = 'ground';
      } else return unable('Unable, instruction not supported.');
    }
    return advanceSurfacePlan(s, p, actions);
  }
  function advanceSurfacePlan(s, p, actions, quiet = false) {
    const [step, ...remaining] = actions;
    if (!step) return { text: 'Clearance complete.' };
    const next =
      step.action === 'cross' && remaining.length === 1 ? remaining[0] : null;
    const holdRunway = next?.action === 'hold' ? next.runway : undefined;
    const combined = next?.action === 'handoffGround' || !!holdRunway;
    const r = command(s, p.id, step.action, step.exit ?? step.runway, {
      quiet: quiet || combined,
    });
    if (r.error) return r;
    if (holdRunway) {
      const m = radioCue(
        s,
        p,
        'crossHold',
        'clearance',
        undefined,
        step.runway,
        holdRunway,
      );
      if (m) p.acknowledgedHold = holdRunway;
      return { text: m?.text || r.text };
    }
    if (step.action === 'cross' || step.action === 'exit') {
      p.surfacePlan = remaining;
      if (combined) {
        p.surfacePlanAcknowledged = true;
        const m = radioCue(
          s,
          p,
          'crossGround',
          'clearance',
          undefined,
          step.runway,
        );
        return { text: m?.text || r.text };
      }
      return r;
    }
    return remaining.length ? advanceSurfacePlan(s, p, remaining) : r;
  }
  function resumeSurfacePlan(s, p) {
    const plan = p.surfacePlan,
      quiet = p.surfacePlanAcknowledged;
    delete p.surfacePlan;
    delete p.surfacePlanAcknowledged;
    if (!plan?.length) return;
    const result = advanceSurfacePlan(s, p, plan, quiet);
    if (result.error) info(s, result.error, p.id, 'advisory');
  }
  function command(
    s: Shift,
    id: string,
    a: string,
    destination?: string,
    { quiet = false } = {},
  ): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished) return { error: 'Unable in our current position.' };
    if (groundDepartures.has(p.id) && p.controller === 'ground')
      return { error: 'Aircraft is still with Ground.' };
    if (a === 'handoffGround' && p.groundHandoff)
      return { error: 'Already on ground frequency.' };
    if (
      a === 'handoffGround' &&
      ['rolling', 'exiting', 'runwaystop'].includes(p.phase)
    )
      return { error: 'Wait until the arrival is clear of the runway.' };
    if (a === 'exit' && p.arrival && p.phase === 'rolling') {
      if (!destination || destination === 'when able') {
        delete p.requestedExit;
        return { text: 'Exit when able; continuing rollout.' };
      }
      if (!tracedExits[p.rwy].some((route) => route.name === destination))
        return {
          error: 'Unable, that exit is not modeled for runway ' + p.rwy + '.',
        };
      const exit = exitAhead(p, destination);
      if (!exit)
        return { error: 'Unable, we have passed taxiway ' + destination + '.' };
      if (!canMakeExit(p, exit.exit[0][0]))
        return { error: 'Unable to make that exit from our current position.' };
      p.requestedExit = destination;
      info(
        s,
        p.id +
          ' will exit runway ' +
          p.rwy +
          ' at taxiway ' +
          destination +
          '.',
        id,
      );
      return {
        text: 'Exit at taxiway ' + destination + '; continuing rollout.',
      };
    }
    if (
      a === 'hold' &&
      (p.holdShortRunway ||
        (p.arrival &&
          p.nextCrossingRunway &&
          ['vacated', 'holdingCross'].includes(p.phase)))
    ) {
      const target = crossingTarget(p);
      if ((destination ?? target) !== target)
        return {
          error: 'Unable, our next hold is runway ' + target + '.',
        };
      const m = radioCue(s, p, 'hold', 'clearance', undefined, target);
      if (m && p.phase === 'vacated') p.acknowledgedHold = target;
      return {
        text: m?.text || 'Holding short of runway ' + target + '.',
      };
    }
    if (!available(p).includes(a))
      return { error: 'Unable in our current position.' };
    const r = lane(p.rwy),
      q = p.motion;
    if (a === 'cross') {
      const target = crossingTarget(p);
      if (!target || (destination && destination !== target))
        return {
          error:
            'Unable, no modeled crossing from our position to runway ' +
            destination +
            '.',
        };
      const departureLeg = p.holdShortRunway
        ? groundDepartures.get(p.id)?.legs[p.groundLeg]
        : undefined;
      const route = departureLeg?.points ?? arrivalLeg(p)?.points;
      if (!route)
        return { error: 'Unable, no modeled crossing from our position.' };
      if (departureLeg) q.route = [...route];
      else q.route.push(...route);
      p.phase = 'crossing';
      p.crossingRunway = target;
      delete p.holdShortRunway;
      delete p.acknowledgedHold;
      const m = quiet
        ? null
        : radioCue(s, p, 'cross', 'clearance', undefined, target);
      return { text: m?.text || 'Crossing clearance applied.' };
    }
    let cue = null;
    if (a === 'land') {
      p.clear = 'land';
      cue = 'land';
    }
    if (a === 'around') {
      const m = startGoAround(s, p, 'ordered');
      return { text: m?.text || 'Go-around started.' };
    }
    if (a === 'continue')
      info(s, 'Approach continues; landing not cleared.', id);
    if (a === 'hold') cue = 'hold';
    if (a === 'lineup' || a === 'takeoff') {
      p.clear = a;
      cue = a;
      if (p.phase === 'lined') {
        p.phase = 'rolling';
        q.spd = q.groundSpeed = 0;
      } else {
        p.phase = 'turning';
        q.route = lineEntry(r, p.departureSlot);
      }
    }
    if (a === 'handoff') {
      const missed = p.phase === 'goaround';
      p.phase = 'departed';
      p.controller = 'departure';
      p.missedApproach = missed;
      if (missed) {
        const m = radioCue(
          s,
          p,
          'missedDeparture',
          'clearance',
          'missed-approach',
        );
        return { text: m?.text || 'Missed approach transferred to departure.' };
      }
      s.moved++;
      s.score += 100;
      cue = 'departure';
    }
    if (a === 'handoffGround') {
      delete p.acknowledgedHold;
      p.groundHandoff = true;
      p.controller = 'ground';
      p.phase = 'taxi';
      cue = 'ground';
      const route = usedExit(p);
      if (route && !p.nextCrossingRunway) q.route.push(...route.ground);
    }
    const m = cue && !quiet ? radioCue(s, p, cue, 'clearance') : null;
    return { text: m?.text || 'Command applied.' };
  }
  function trafficAhead(planes, p) {
    const q = p.motion,
      to = q.route[0];
    if (!to) return Infinity;
    const [x, z] = localToWorld(lane(p.rwy), to);
    const dx = x - p.x,
      dz = z - p.z,
      d = Math.hypot(dx, dz);
    if (d < 0.01) return Infinity;
    let distance = Infinity;
    for (const o of planes) {
      if (
        o === p ||
        o.motion.y > 4 ||
        ['parked', 'departed', 'final'].includes(o.phase)
      )
        continue;
      const u = o.x - p.x,
        v = o.z - p.z,
        along = (u * dx + v * dz) / d;
      if (along > 0 && Math.abs(u * dz - v * dx) / d < 43)
        distance = Math.min(distance, along);
    }
    return distance;
  }
  function surfaceStopDistance(
    planes: Aircraft[],
    p: Aircraft,
    r: ReturnType<typeof lane>,
    sharesSurface: (other: Aircraft) => boolean,
    to = p.motion.route[0],
  ) {
    const q = p.motion;
    if (!to) return Infinity;
    const dx = to[0] - q.x,
      dz = to[1] - q.z,
      length = Math.hypot(dx, dz);
    if (!length) return Infinity;
    let limit = Infinity;
    for (const o of planes) {
      if (o === p || !sharesSurface(o)) continue;
      const [x, z] = worldToLocal(r, [o.x, o.z]);
      const u = x - q.x,
        v = z - q.z;
      const along = (u * dx + v * dz) / length;
      const across = (u * dz - v * dx) / length;
      if (along > 0 && Math.abs(across) < SURFACE_SPACING) {
        const edge = along - Math.sqrt(SURFACE_SPACING ** 2 - across ** 2);
        limit = Math.min(limit, Math.max(0, edge));
      }
    }
    return limit;
  }
  const onGround = (p: Aircraft) =>
    p.motion.y <= 4 && !['final', 'parked', 'departed'].includes(p.phase);
  // Look ahead at apron merges: yield before the common pavement, not
  // nose-to-nose at the existing surface-spacing limit. The closer aircraft
  // has priority (stable id breaks ties). Runway crossings are still handled
  // exclusively by the runway clearance/occupancy rules.
  const MERGE_LOOKAHEAD = 220;
  function departureMergeLimits(planes: Aircraft[]) {
    const taxiing = planes.filter(
      (p) => p.phase === 'taxiIn' && groundDepartures.has(p.id),
    );
    const samples = taxiing.map((p) => {
      const r = lane(p.rwy);
      const points = [
        [p.x, p.z] as Point,
        ...p.motion.route.map((point) => localToWorld(r, point)),
      ];
      const path = [{ x: p.x, z: p.z, distance: 0 }];
      let distance = 0,
        next = 15;
      for (let i = 1; i < points.length && next <= MERGE_LOOKAHEAD; i++) {
        const [ax, az] = points[i - 1],
          [bx, bz] = points[i];
        const length = Math.hypot(bx - ax, bz - az);
        if (!length) continue;
        while (next <= distance + length && next <= MERGE_LOOKAHEAD) {
          const f = (next - distance) / length;
          path.push({
            x: ax + f * (bx - ax),
            z: az + f * (bz - az),
            distance: next,
          });
          next += 15;
        }
        distance += length;
      }
      return { p, path };
    });
    const limits = new Map<string, number>();
    for (let i = 0; i < samples.length; i++) {
      const a = samples[i];
      for (let j = i + 1; j < samples.length; j++) {
        const b = samples[j];
        if (Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z) > MERGE_LOOKAHEAD * 2 + 30)
          continue;
        let merge: [number, number] | undefined;
        for (const x of a.path)
          for (const y of b.path) {
            if (merge && x.distance + y.distance >= merge[0] + merge[1])
              continue;
            if (Math.hypot(x.x - y.x, x.z - y.z) < 25)
              merge = [x.distance, y.distance];
          }
        if (!merge) continue;
        const [aDistance, bDistance] = merge;
        const aFirst =
          aDistance < bDistance || (aDistance === bDistance && a.p.id < b.p.id);
        const loser = aFirst ? b : a;
        const distance = aFirst ? bDistance : aDistance;
        const hold = Math.max(0, distance - SURFACE_SPACING - 25);
        limits.set(
          loser.p.id,
          Math.min(limits.get(loser.p.id) ?? Infinity, hold),
        );
      }
    }
    return limits;
  }
  function stepPlane(
    s,
    p,
    dt,
    distance,
    planes: Aircraft[],
    mergeLimit = Infinity,
  ) {
    const r = lane(p.rwy),
      q = p.motion;
    let out;
    const advance = (control) => advanceAircraft(q, control, dt);
    const taxiArrival = () =>
      advance({
        mode: 'ground',
        speed: q.perf.taxi,
        trafficDistance: distance,
        stopDistance: surfaceStopDistance(planes, p, r, onExitTaxiway),
      });
    const taxiDeparture = (push: boolean) =>
      advance({
        mode: 'ground',
        speed: push ? PUSHBACK_SPEED : q.perf.taxi,
        push,
        trafficDistance: distance,
        stopDistance: Math.min(
          surfaceStopDistance(planes, p, r, onGround),
          mergeLimit,
        ),
      });
    switch (p.phase) {
      case 'final':
        advance({
          mode: 'glideslope',
          threshold: r.threshold,
          slope: HEIGHT,
          speed: APPROACH,
          acceleration: 1.2,
        });
        if (!p.checked && !p.clear && q.x < r.threshold + 2350) {
          p.checked = true;
          radioCue(s, p, 'confirmLand');
        }
        if (q.x <= r.threshold + SHORT_FINAL_CHECK && p.clear !== 'land') {
          startGoAround(s, p, 'no-landing-clearance');
        } else if (q.x <= r.threshold) {
          p.phase = 'rolling';
          info(s, 'Touchdown runway ' + p.rwy + '.', p.id);
        }
        break;
      case 'goaround':
        advance({ mode: 'straight', speed: 78, acceleration: 2, climb: 9 });
        if (q.x < -450) {
          p.phase = 'departed';
          p.controller = 'departure';
          p.missedApproach = true;
          info(s, 'Missed approach transferred to departure.', p.id);
        }
        break;
      case 'gate':
        if (s.t >= p.pushbackAt) {
          p.phase = 'pushing';
          delete p.pushbackAt;
          q.route = [...groundDepartures.get(p.id).reverse];
        }
        break;
      case 'pushing':
        if (taxiDeparture(true).routeDone) continueGroundTaxi(p, 0);
        break;
      case 'taxiIn':
        if (!taxiDeparture(false).routeDone) break;
        if (!continueGroundTaxi(p, (p.groundLeg ?? -1) + 1)) {
          p.phase = 'holding';
          p.controller = 'tower';
          delete p.groundLeg;
          if (shouldReportHold(p, p.rwy)) radioCue(s, p, 'departureCheckIn');
        } else {
          const target = groundDepartures.get(p.id)?.legs[p.groundLeg].runway;
          if (target) {
            p.controller = 'tower';
            p.holdShortRunway = target;
            if (shouldReportHold(p, target))
              radioCue(s, p, 'departureCheckIn', 'request', undefined, target);
          }
        }
        break;
      case 'turning':
        out = advance({
          mode: 'ground',
          speed: LINEUP_SPEED,
          trafficDistance: distance,
        });
        if (out.routeDone) {
          p.phase = p.clear === 'takeoff' ? 'rolling' : 'lined';
          q.heading = Math.PI;
          q.spd = 0;
        }
        break;
      case 'rolling':
        if (!p.arrival) {
          advance(takeoffControl(q));
          if (q.y > RUNWAY_CLEAR_HEIGHT) p.phase = 'airborne';
        } else {
          const route = chooseExit(p, planes, r);
          if (!route) {
            p.phase = 'runwaystop';
            q.stopMotion = true;
            info(s, 'Aircraft stopped on runway ' + p.rwy + '.', p.id, 'alert');
            break;
          }
          const exit = route.exit[0][0];
          p.exitName = route.name;
          p.runwayExit = exit;
          const open = exitOpen(p, planes, r, exit);
          const waypoint = open
            ? exit
            : Math.max(
                exit,
                q.x -
                  surfaceStopDistance(planes, p, r, onExitTaxiway, [exit, 0]),
              );
          const target = open
            ? Math.hypot(TURN, stoppingSpeed(q.perf.brake, q.x - exit - 9))
            : stoppingSpeed(q.perf.brake, q.x - waypoint);
          out = advance({
            mode: 'brake',
            speed: Math.min(open ? Math.max(q.spd, TURN) : q.spd, target),
            rate: q.perf.brake,
            waypoint,
            waypointSpeed: open ? TURN + 0.15 : Infinity,
          });
          if (out.reachedWaypoint && open) {
            p.phase = 'exiting';
            p.nextCrossingRunway = route.crossings[0]?.runway;
            q.transferGroundSpeed = true;
            q.route = route.exit.slice(1);
            if (!route.name) p.skipped = exit === r.lateExit;
          } else if (out.reachedWaypoint) {
            q.stopMotion = true;
          } else if (
            q.x < exit &&
            p.requestedExit === route.name &&
            route.name
          ) {
            delete p.requestedExit;
            info(
              s,
              'Missed taxiway ' + route.name + '. Continuing rollout.',
              p.id,
              'advisory',
            );
          }
        }
        break;
      case 'crossing':
        out = p.groundLeg === undefined ? taxiArrival() : taxiDeparture(false);
        if (out.routeDone) {
          if (p.groundLeg !== undefined) {
            if (p.controller === 'tower')
              info(
                s,
                'Runway ' + p.crossingRunway + ' crossed and clear.',
                p.id,
              );
            delete p.crossingRunway;
            delete p.surfacePlan;
            if (!p.acknowledgedHold) p.controller = 'ground';
            continueGroundTaxi(p, p.groundLeg + 1);
            break;
          }
          p.phase = 'vacated';
          p.crossedRunway = p.crossingRunway;
          info(s, 'Runway ' + p.crossedRunway + ' crossed and clear.', p.id);
          delete p.crossingRunway;
          q.route = [...arrivalLeg(p).after];
          p.arrivalCrossingIndex = (p.arrivalCrossingIndex ?? 0) + 1;
          p.nextCrossingRunway = arrivalLeg(p)?.runway;
          resumeSurfacePlan(s, p);
        }
        break;
      case 'exiting':
      case 'vacated':
      case 'taxi':
        out = taxiArrival();
        if (
          p.phase === 'exiting' &&
          !onRunway(protectedArea(p.rwy), localToWorld(r, [q.x, q.z]))
        ) {
          p.phase = 'vacated';
          info(
            s,
            'Runway ' +
              p.rwy +
              ' vacated' +
              (p.exitName ? ' via taxiway ' + p.exitName : '') +
              '.',
            p.id,
          );
          resumeSurfacePlan(s, p);
        }
        if (p.phase === 'vacated' && p.nextCrossingRunway && out.routeDone) {
          p.phase = 'holdingCross';
          if (shouldReportHold(p, p.nextCrossingRunway))
            info(
              s,
              'Holding short of runway ' + p.nextCrossingRunway + '.',
              p.id,
            );
        }
        if (p.phase === 'taxi' && out.routeDone) {
          p.phase = 'parked';
          s.moved++;
          s.score += 100;
          info(s, 'Ground has the aircraft.', p.id);
        }
        break;
      case 'airborne':
      case 'departed':
        if (p.missedApproach)
          advance({ mode: 'straight', speed: 78, acceleration: 2, climb: 9 });
        else if (!p.arrival)
          advance({
            mode: 'straight',
            speed: q.spd,
            acceleration: 0,
            climb: q.perf.climb,
          });
        break;
    }
    resolveMotionTransitions(q);
    sync(p);
  }
  const pairKey = (a: Aircraft, b: Aircraft) =>
    JSON.stringify([a.id, b.id].sort());
  const pairNames = (a: Aircraft, b: Aircraft) =>
    (a.callsign ?? a.id) + ' and ' + (b.callsign ?? b.id);
  function checkRunwayConflicts(s: Shift, planes: Aircraft[]) {
    const previous = new Set(s.runwayConflicts);
    const current = new Set<string>();
    for (const [pavement, r] of monitoredRunways) {
      const usesRunway = (p: Aircraft) =>
        directions[p.crossingRunway ?? p.rwy].pavement === pavement;
      const occupants = planes.filter((p) => physicallyOccupies(p, r.rwy));
      for (let i = 0; i < occupants.length; i++) {
        const a = occupants[i];
        for (const b of occupants.slice(i + 1)) {
          if (!usesRunway(a) && !usesRunway(b)) continue;
          const pair = pairKey(a, b);
          if (!previous.has(pair) && !current.has(pair)) {
            s.conflicts++;
            s.score -= 100;
            info(
              s,
              'Runway ' +
                r.rwy +
                ' conflict: ' +
                pairNames(a, b) +
                ' occupying the runway together.',
              a.id,
              'alert',
            );
          }
          current.add(pair);
        }
      }
    }
    s.activeConflict = current.size > 0;
    s.runwayConflicts = [...current];
  }
  function checkSeparation(s: Shift, planes: Aircraft[]) {
    for (let i = 0; i < planes.length; i++) {
      const a = planes[i];
      for (let j = i + 1; j < planes.length; j++) {
        const b = planes[j];
        const squared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        if (squared >= MIN_SEPARATION ** 2) continue;
        const distance = Math.sqrt(squared);
        s.separationFailure = { airplanes: [a.id, b.id], distance };
        if (!s.runwayConflicts.includes(pairKey(a, b))) s.conflicts++;
        s.score = 0;
        s.activeConflict = true;
        s.finished = true;
        info(
          s,
          pairNames(a, b) +
            ' came within ' +
            Math.round(distance) +
            ' m. Shift failed.',
          a.id,
          'alert',
        );
        return;
      }
    }
  }
  function step(s: Shift, dt: number) {
    if (s.finished) return;
    s.t = Math.min(s.shiftDuration, s.t + dt);
    s.activeConflict = false;
    s.queue = s.queue.filter((seed) => {
      const [id, rwy, due] = seed;
      if (due > s.t) return true;
      if (groundDepartures.has(id)) {
        if (groundStartBlocked(s.planes, id)) return true;
        s.planes[id] = plane(...seed, -1, s.t);
        return false;
      }
      const r = lane(rwy),
        movesToHold = directions[rwy].taxiIn;
      const waiting = Object.values(s.planes).filter(
        (o) =>
          o.rwy === rwy &&
          ['holding', 'lineupwait', 'taxiIn', 'turning'].includes(o.phase),
      );
      const slot =
        r.routes && !fleet[id].arrival
          ? Math.max(
              movesToHold ? -1 : -2,
              ...waiting.map((o) => o.departureSlot ?? -1),
            ) + 1
          : -1;
      if (r.routes && slot >= r.routes.entry.queue.length) return true;
      const p = plane(...seed, slot);
      if (!p.arrival) {
        if (r.routes && movesToHold) {
          p.phase = 'taxiIn';
          p.motion.route = tracedFeed(r, slot);
        } else if (!r.routes && movesToHold) {
          p.phase = 'taxiIn';
          p.motion.z =
            r.side *
            Math.max(
              taxi.queue,
              ...waiting.map((o) => Math.abs(o.motion.z) + 100),
            );
          p.motion.route = [[r.entry, taxi.hold * r.side]];
          sync(p);
        } else if (!r.routes && waiting.length) {
          p.motion.z =
            r.side *
            (Math.max(...waiting.map((o) => Math.abs(o.motion.z))) + 100);
          sync(p);
        }
      }
      if (
        !p.arrival &&
        Object.values(s.planes).some(
          (o) =>
            onGround(o) && Math.hypot(o.x - p.x, o.z - p.z) < MIN_SEPARATION,
        )
      )
        return true;
      s.planes[p.id] = p;
      if (p.phase !== 'taxiIn')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
      return false;
    });
    const ps = Object.values(s.planes).filter(
      (p) => p.phase !== 'parked' && (p.phase !== 'departed' || p.y < 1500),
    );
    const context = ps.map((p): [Aircraft, number] => [p, trafficAhead(ps, p)]);
    const mergeLimits = departureMergeLimits(ps);
    for (const [p, distance] of context)
      stepPlane(
        s,
        p,
        Math.min(dt, s.t - p.due),
        distance,
        ps,
        mergeLimits.get(p.id),
      );
    checkRunwayConflicts(s, ps);
    checkSeparation(s, ps);
    if (s.finished) return;
    if (
      s.t >= s.shiftDuration - 1e-8 ||
      (!mission.fullDuration &&
        !s.queue.length &&
        ps.every((p) => ['parked', 'departed'].includes(p.phase)))
    ) {
      s.finished = true;
      info(s, 'Shift complete.');
    }
  }

  return {
    mission,
    fresh,
    radioCue,
    activate,
    parse,
    transmit,
    addressedPilot,
    pilotSituation,
    clearance,
    command,
    step,
    occupied,
    taxiPaths,
    available,
  };
}
