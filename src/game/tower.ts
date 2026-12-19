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
  resolveMotionTransitions,
  stoppingSpeed,
} from './aircraft-dynamics.ts';
import { pilotMessage } from '../radio/pilot-radio.ts';
import {
  parse as sharedParse,
  resolveRadioCorrection,
  normalizeTowerAddress,
} from './phraseology.ts';

export function createTower(mission: Mission) {
  const { airport, active, fleet, seeds: source, approach: APPROACH } = mission;
  const { layout, directions, taxi } = airport;
  const {
    lane,
    localToWorld,
    worldToLocal,
    tracedExits,
    tracedFeed,
    lineEntry,
    cross,
    crossingRoute,
    taxiPaths,
    groundDeparture,
    exitRoute,
    exitOffset,
    entryOffset,
  } = createAirportGeometry(airport);
  const CLEAR = layout.clear,
    TURN = 14,
    HEIGHT = 0.052;
  const SURFACE_SPACING = 80;
  const GATE_WAIT = 4;
  const PUSHBACK_SPEED = 4;
  const transverse = (a: string, b: string) =>
    directions[a].axis !== directions[b].axis;
  const groundDepartures = new Map(
    source.flatMap(([id, runway]) => {
      const stand = fleet[id].departureStand;
      if (fleet[id].arrival) return [];
      const paths = groundDeparture(stand, runway);
      if (!paths) return [];
      const r = lane(runway);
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
      return [[id, { start, parkedAt, reverse, legs }] as const];
    }),
  );
  const usedExit = (p: Aircraft) =>
    tracedExits[p.rwy].find((route) => route.name === p.exitName);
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
    name: string | undefined,
    late: boolean,
  ) {
    if (
      o === p ||
      !o.arrival ||
      (o.rwy !== p.rwy && cross(o.rwy) !== p.rwy && cross(p.rwy) !== o.rwy) ||
      (o.phase !== 'rolling' && !onExitTaxiway(o))
    )
      return false;
    if (name) {
      const planned = o.phase === 'rolling' && exitAhead(o, o.requestedExit);
      return (o.requestedExit && planned ? planned.name : o.exitName) === name;
    }
    const r = lane(o.rwy);
    const x = late ? r.lateExit : r.exit;
    return !o.exitName && o.runwayExit === x;
  }
  function chooseExit(
    p: Aircraft,
    planes: Aircraft[],
    r: ReturnType<typeof lane>,
  ) {
    const choices: { name?: string; exit: Point[] }[] = r.routes?.exits
      ? tracedExits[p.rwy]
      : [r.exit, r.lateExit].map((x) => ({ exit: [[x, 0], ...exitRoute(x)] }));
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
          !planes.some((o) => exitInUse(p, o, route.name, x === r.lateExit))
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
  function plane(id: string, rwy: string, due: number, slot = -1): Aircraft {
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
      taxi: 12,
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
  function groundStartBlocked(planes: Shift['planes'], id: string) {
    const route = groundDepartures.get(id);
    if (!route) return false;
    const stand = fleet[id].departureStand;
    const [x, z] = route.start;
    return Object.values(planes).some((p) =>
      stand
        ? fleet[p.id]?.departureStand === stand &&
          (p.phase === 'gate' || p.phase === 'pushing')
        : onGround(p) && Math.hypot(p.x - x, p.z - z) < SURFACE_SPACING,
    );
  }
  function continueGroundTaxi(p: Aircraft, index: number) {
    const leg = groundDepartures.get(p.id)?.legs[index];
    if (!leg) return false;
    p.groundLeg = index;
    p.phase = leg.runway ? 'holdingCross' : 'taxiIn';
    if (!leg.runway) p.motion.route = [...leg.points];
    return true;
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
  ) {
    const m = pilotMessage(p.id, key, cause, rwy, mission);
    if (m) s.events.push({ ...m, kind, t: s.t });
    return m;
  }
  function activate(s: Shift) {
    info(s, mission.intro);
    for (const p of Object.values(s.planes))
      if (p.controller === 'tower')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
  }
  const available = (p) =>
    !p || p.controller === 'ground' || p.groundHandoff
      ? []
      : {
          final:
            p.clear === 'land' ? ['around'] : ['land', 'continue', 'around'],
          holding: ['lineup', 'takeoff', 'hold'],
          lined: ['takeoff'],
          vacated:
            cross(p.rwy) && !p.crossedRunway
              ? ['handoffGround', 'cross']
              : ['handoffGround'],
          holdingCross: ['cross', 'handoffGround'],
          airborne: p.arrival ? [] : ['handoff'],
          goaround: p.arrival && p.motion.y >= 17 ? ['handoff'] : [],
        }[p.phase] || [];
  // Cross-direction traffic shares only the physical intersections. Keep
  // airborne traffic in the contact check until it has climbed clear.
  function intersects(p: Aircraft, rwy: string) {
    if (
      !transverse(p.rwy, rwy) ||
      p.y >= 14 ||
      ![
        'rolling',
        'airborne',
        'departed',
        'exiting',
        'crossing',
        'runwaystop',
      ].includes(p.phase)
    )
      return false;
    const r = lane(rwy),
      [x, z] = worldToLocal(r, [p.x, p.z]);
    return x >= 0 && x <= r.len && Math.abs(z) < CLEAR;
  }
  const reservation = (p, rwy) =>
    intersects(p, rwy)
      ? true
      : p.phase === 'crossing'
        ? p.crossingRunway === rwy
        : p.rwy === rwy &&
          (p.phase === 'turning' ||
            p.phase === 'lined' ||
            p.phase === 'rolling' ||
            (p.phase === 'exiting' && p.motion.z < CLEAR) ||
            p.phase === 'runwaystop');
  const occupied = (s: Shift, rwy: string) =>
    Object.values(s.planes).some((p) => reservation(p, rwy));
  // Treat the departure entry and each crossing as separate runway segments.
  // This clearance buffer is game geometry, not a real separation minimum.
  const GAME_ENTRY_GAP = 125;
  const lineupOnly = (p) =>
    !p.arrival &&
    ['lined', 'turning'].includes(p.phase) &&
    p.clear === 'lineup';
  const rollingDeparture = (p) =>
    !p.arrival && p.phase === 'rolling' && p.motion.spd > 0;
  const runwayEntry = (r: ReturnType<typeof lane>) =>
    r.routes?.entry.line.at(-1)[0] ?? r.entry + entryOffset;
  const clearOfEntry = (p, r) => p.motion.x < runwayEntry(r) - GAME_ENTRY_GAP;
  const landedAhead = (p, r) =>
    p.arrival &&
    p.motion.y <= 0.05 &&
    ['rolling', 'exiting'].includes(p.phase) &&
    p.motion.x < r.threshold &&
    clearOfEntry(p, r);
  const canFollowForLineup = (p, r) => rollingDeparture(p) || landedAhead(p, r);
  const onShortFinal = (p, rwy, distance) =>
    p.rwy === rwy &&
    p.phase === 'final' &&
    p.clear === 'land' &&
    p.motion.x < lane(rwy).threshold + distance;
  function blocksIntersectingTakeoff(p: Aircraft, r: ReturnType<typeof lane>) {
    if (p.arrival && p.phase === 'rolling') {
      // Check the remaining rollout in the departure runway's frame.
      // Physical occupancy is checked separately, including the far edge.
      const [x, z] = worldToLocal(r, [p.x, p.z]);
      const [endX, endZ] = worldToLocal(r, localToWorld(lane(p.rwy), [0, 0]));
      if (z * endZ > 0 || endZ === z) return false;
      const intersection = x + ((endX - x) * z) / (z - endZ);
      return intersection >= 0 && intersection <= r.len;
    }
    return (
      ['rolling', 'turning', 'crossing'].includes(p.phase) ||
      onShortFinal(p, p.rwy, APPROACH * 45)
    );
  }
  function lineupCanEnter(p, others, r) {
    return !others.some(
      (o) =>
        o !== p &&
        reservation(o, p.rwy) &&
        !(
          o.id === p.lineupBehind &&
          canFollowForLineup(o, r) &&
          clearOfEntry(o, r)
        ),
    );
  }
  function crossingBlocked(s: Shift, p, target, a: Point, b: Point) {
    const from = lane(p.rwy),
      to = lane(target);
    if (
      Object.values(s.planes).some(
        (o) =>
          transverse(o.rwy, target) && ['rolling', 'turning'].includes(o.phase),
      )
    )
      return true;
    const ax = worldToLocal(to, localToWorld(from, a))[0],
      bx = worldToLocal(to, localToWorld(from, b))[0];
    const low = Math.min(ax, bx) - GAME_ENTRY_GAP,
      high = Math.max(ax, bx) + GAME_ENTRY_GAP;
    return Object.values(s.planes).some(
      (o) =>
        o !== p &&
        (onShortFinal(o, target, 2350) ||
          (reservation(o, target) &&
            !(
              lineupOnly(o) &&
              o.rwy === target &&
              (Math.min(o.motion.x, runwayEntry(to)) > high ||
                Math.max(o.motion.x, to.routes?.entry.line[0][0] ?? to.entry) <
                  low)
            ))),
    );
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
    const c = sharedParse(normalized, planes);
    if (c.error)
      return mentions.length === 0 &&
        /\b(?:runway|rwy)\b/i.test(text) &&
        /active\./.test(c.error)
        ? { error: runwayError }
        : c;
    if (/\b(?:runway|rwy)\b/i.test(text.replace(runwayMention, '')))
      return { error: runwayError };
    const p = planes[c.id];
    if (!p) return { error: 'Say again, with the full callsign.' };
    if (
      c.then ||
      ['cross', 'handoffGround', 'hold', 'exitBravo', 'exitDelta'].includes(
        c.action,
      )
    )
      return { error: 'Say again the full surface clearance.' };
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
    const crossingLink = p.arrival && cross(p.rwy) && !p.crossedRunway;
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
    for (const a of actions) {
      const unable = (text) => ({ error: text });
      if (stop)
        return unable(
          'Unable, the hold-short limit must be resolved before continuing.',
        );
      if (a.action === 'exit') {
        if (node !== 'rollout')
          return unable('Unable to exit from our current position.');
        node = crossingLink ? 'nearCrossing' : 'clear';
      } else if (a.action === 'cross') {
        if (node !== 'nearCrossing' || a.runway !== cross(p.rwy))
          return unable(
            'Unable, no modeled crossing from our position to runway ' +
              a.runway +
              '.',
          );
        node = 'clear';
      } else if (a.action === 'hold') {
        const next =
          node === 'departureHold'
            ? p.rwy
            : node === 'nearCrossing'
              ? cross(p.rwy)
              : null;
        if (!next || a.runway !== next)
          return unable(
            'Unable, no modeled hold point from our position for runway ' +
              a.runway +
              '.',
          );
        stop = next;
      } else if (a.action === 'handoffGround') {
        if (!['nearCrossing', 'clear'].includes(node))
          return unable('Wait until the arrival is clear of the runway.');
        node = 'ground';
      } else return unable('Unable, instruction not supported.');
    }
    return advanceSurfacePlan(s, p, actions);
  }
  function advanceSurfacePlan(s, p, actions, quiet = false) {
    const [step, ...remaining] = actions;
    if (!step) return { text: 'Clearance complete.' };
    const combined =
      step.action === 'cross' &&
      remaining.length === 1 &&
      remaining[0].action === 'handoffGround';
    const r = command(s, p.id, step.action, step.exit ?? step.runway, {
      quiet: quiet || combined,
    });
    if (r.error) return r;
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
      p.arrival &&
      cross(p.rwy) &&
      !p.crossedRunway &&
      ['vacated', 'holdingCross'].includes(p.phase)
    ) {
      if (destination !== cross(p.rwy))
        return {
          error: 'Unable, our next hold is runway ' + cross(p.rwy) + '.',
        };
      const m = radioCue(s, p, 'hold', 'clearance', undefined, destination);
      return {
        text: m?.text || 'Holding short of runway ' + cross(p.rwy) + '.',
      };
    }
    if (!available(p).includes(a))
      return { error: 'Unable in our current position.' };
    const r = lane(p.rwy),
      q = p.motion;
    const others = Object.values(s.planes).filter((o) => o !== p);
    const occupying = others.filter((o) => reservation(o, p.rwy));
    const predecessor =
      occupying.length === 1 && canFollowForLineup(occupying[0], r)
        ? occupying[0]
        : null;
    if (['lineup', 'takeoff'].includes(a)) {
      // Reserve time to pass the intersecting pair, without locking the
      // parallel departure runway. This is a game buffer in metres.
      if (
        a === 'takeoff' &&
        others.some(
          (o) => transverse(o.rwy, p.rwy) && blocksIntersectingTakeoff(o, r),
        )
      )
        return { error: 'Unable takeoff, intersecting runway traffic.' };
      const bypassingHold = others.find(
        (o) =>
          o.rwy === p.rwy &&
          ['holding', 'lineupwait'].includes(o.phase) &&
          (r.routes
            ? o.departureSlot < p.departureSlot
            : Math.abs(o.motion.z) < Math.abs(q.z) - 12),
      );
      if (bypassingHold)
        return {
          error:
            'Unable, entry to runway ' +
            p.rwy +
            ' is blocked by ' +
            (bypassingHold.callsign ?? bypassingHold.id) +
            '.',
        };
      if (
        a === 'takeoff' &&
        others.some((o) => onShortFinal(o, p.rwy, mission.shortFinal))
      )
        return {
          error:
            'Unable takeoff, a cleared arrival is on short final for ' +
            p.rwy +
            '.',
        };
      if (occupying.length && (a !== 'lineup' || !predecessor))
        return {
          error:
            'Unable, ' +
            occupying.map((o) => o.callsign ?? o.id).join(' and ') +
            ' still blocking runway ' +
            p.rwy +
            '.',
        };
      // A player can issue a bad line-up on an open entry. The approaching crew
      // still goes around if the runway remains occupied; that is a scored conflict.
    }
    if (a === 'cross') {
      const target = destination ?? cross(p.rwy);
      if (!target || target !== cross(p.rwy))
        return {
          error:
            'Unable, no modeled crossing from our position to runway ' +
            target +
            '.',
        };
      const traced = usedExit(p);
      const route =
        traced?.cross ?? crossingRoute(p.rwy, p.skipped ? r.lateExit : r.exit);
      const hold = traced?.exit.at(-1) ?? route[1];
      if (crossingBlocked(s, p, target, hold, route.at(-1)))
        return {
          error:
            'Unable, runway ' +
            target +
            ' crossing blocked or arrival on final.',
        };
      if (traced) q.route.push(...route);
      else {
        // Join the existing path ahead without returning to the merge or hold line.
        while (route.length > 1 && route[0][1] <= q.z + 0.04) route.shift();
        q.route = route;
      }
      p.phase = 'crossing';
      p.crossingRunway = target;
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
        if (a === 'lineup' && predecessor) p.lineupBehind = predecessor.id;
        else delete p.lineupBehind;
        if (a === 'lineup' && !lineupCanEnter(p, others, r))
          p.phase = 'lineupwait';
        else {
          p.phase = 'turning';
          q.route = lineEntry(r, p.departureSlot);
        }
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
      p.groundHandoff = true;
      p.controller = 'ground';
      p.phase = 'taxi';
      cue = 'ground';
      // Continue to the modeled ground-control boundary; do not simulate gate parking.
      const traced = usedExit(p);
      if (traced) {
        if (!traced.cross || p.crossedRunway) q.route.push(...traced.ground);
      } else {
        const x =
          cross(p.rwy) && p.arrival && !p.crossedRunway
            ? (p.skipped ? r.lateExit : r.exit) + exitOffset
            : q.x;
        const z = p.crossedRunway
          ? Math.max(q.z + 17, 121)
          : Math.max(q.z, 121);
        q.route = [
          [x - 78, z],
          [x - 190, z],
        ];
      }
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
  function stepPlane(s, p, dt, busy, distance, planes: Aircraft[]) {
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
        stopDistance:
          p.controller === 'ground'
            ? surfaceStopDistance(planes, p, r, onGround)
            : Infinity,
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
        if (q.x <= r.threshold + 330 && (busy || p.clear !== 'land')) {
          startGoAround(
            s,
            p,
            busy ? 'occupied-runway' : 'no-landing-clearance',
          );
          if (busy) {
            s.conflicts++;
            s.score -= 100;
            s.activeConflict = true;
            info(
              s,
              'Runway ' + p.rwy + ' still occupied on short final.',
              p.id,
              'alert',
            );
          }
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
        if (s.t - p.due >= GATE_WAIT) {
          p.phase = 'pushing';
          q.route = [...groundDepartures.get(p.id).reverse];
        }
        break;
      case 'pushing':
        if (taxiDeparture(true).routeDone) continueGroundTaxi(p, 0);
        break;
      case 'taxiIn':
        if (
          taxiDeparture(false).routeDone &&
          !continueGroundTaxi(p, (p.groundLeg ?? -1) + 1)
        ) {
          p.phase = 'holding';
          p.controller = 'tower';
          delete p.groundLeg;
          radioCue(s, p, 'departureCheckIn');
        }
        break;
      case 'holdingCross': {
        const leg = groundDepartures.get(p.id)?.legs[p.groundLeg];
        if (
          !leg?.runway ||
          crossingBlocked(s, p, leg.runway, [q.x, q.z], leg.points.at(-1))
        )
          break;
        const [x, z] = localToWorld(r, leg.points.at(-1));
        if (
          planes.some(
            (o) =>
              o !== p &&
              onGround(o) &&
              Math.hypot(o.x - x, o.z - z) < SURFACE_SPACING,
          )
        )
          break;
        p.phase = 'crossing';
        p.crossingRunway = leg.runway;
        q.route = [...leg.points];
        break;
      }
      case 'turning':
        out = advance({ mode: 'ground', speed: 9, trafficDistance: distance });
        if (out.routeDone) {
          p.phase = p.clear === 'takeoff' ? 'rolling' : 'lined';
          q.heading = Math.PI;
          q.spd = 0;
        }
        break;
      case 'rolling':
        if (!p.arrival) {
          advance({
            mode: 'accelerate',
            speed: 92,
            acceleration: q.perf.takeoffAccel,
            climbAbove: q.perf.rotation,
            climb: q.perf.climb,
          });
          if (q.y > 17) p.phase = 'airborne';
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
        out =
          p.controller === 'ground' && !p.arrival
            ? taxiDeparture(false)
            : taxiArrival();
        if (out.routeDone) {
          if (p.controller === 'ground' && !p.arrival) {
            delete p.crossingRunway;
            continueGroundTaxi(p, p.groundLeg + 1);
            break;
          }
          p.phase = 'vacated';
          p.crossedRunway = p.crossingRunway;
          info(s, 'Runway ' + p.crossedRunway + ' crossed and clear.', p.id);
          delete p.crossingRunway;
          resumeSurfacePlan(s, p);
        }
        break;
      case 'exiting':
      case 'vacated':
      case 'taxi':
        out = taxiArrival();
        if (p.phase === 'exiting' && q.z >= CLEAR) {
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
          if (cross(p.rwy) && !usedExit(p))
            q.route = crossingRoute(
              p.rwy,
              p.skipped ? r.lateExit : r.exit,
            ).slice(0, 2);
          resumeSurfacePlan(s, p);
        }
        if (
          p.phase === 'vacated' &&
          cross(p.rwy) &&
          !p.crossedRunway &&
          out.routeDone
        ) {
          p.phase = 'holdingCross';
          info(s, 'Holding short of runway ' + cross(p.rwy) + '.', p.id);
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
  // Terminal outcome only for modeled low-altitude contact, not for a shared
  // runway reservation. Approximate each airframe's near-fuselage footprint.
  function runwayContact(planes, rwy) {
    const r = lane(rwy),
      near = planes.filter((p) => reservation(p, rwy) && p.motion.y < 14);
    for (let i = 0; i < near.length; i++)
      for (let j = i + 1; j < near.length; j++) {
        const a = near[i],
          b = near[j];
        if (Math.abs(a.y - b.y) >= 8) continue;
        const [ax, az] = worldToLocal(r, [a.x, a.z]),
          [bx, bz] = worldToLocal(r, [b.x, b.z]);
        const along = Math.abs(ax - bx),
          across = Math.abs(az - bz);
        const length =
          (a.airframe === 'widebody' ? 26 : 17) +
          (b.airframe === 'widebody' ? 26 : 17);
        if (
          ((along / length) * along) / length + ((across / 10) * across) / 10 <
          1
        )
          return [a.id, b.id];
      }
    return null;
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
        s.planes[id] = plane(...seed);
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
      s.planes[p.id] = p;
      if (p.phase !== 'taxiIn')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
      return false;
    });
    const ps = Object.values(s.planes).filter(
      (p) =>
        !p.operation ||
        (p.phase !== 'parked' && (p.phase !== 'departed' || p.y < 1500)),
    );
    for (const p of ps)
      if (p.phase === 'lineupwait' && lineupCanEnter(p, ps, lane(p.rwy))) {
        p.phase = 'turning';
        p.motion.route = lineEntry(lane(p.rwy), p.departureSlot);
      }
    const context = ps.map((p): [Aircraft, boolean, number] => [
      p,
      ps.some((o) => o !== p && reservation(o, p.rwy)),
      trafficAhead(ps, p),
    ]);
    for (const [p, busy, distance] of context)
      stepPlane(s, p, Math.min(dt, s.t - p.due), busy, distance, ps);
    for (const rwy of active) {
      const airplanes = runwayContact(ps, rwy);
      if (airplanes) {
        s.collision = { rwy, airplanes };
        s.conflicts++;
        s.score = 0;
        s.activeConflict = true;
        s.finished = true;
        info(
          s,
          'Runway collision on ' +
            rwy +
            ': ' +
            airplanes.join(' and ') +
            '. Shift failed.',
          airplanes[0],
          'alert',
        );
        return;
      }
    }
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
    clearance,
    command,
    step,
    occupied,
    taxiPaths,
    available,
  };
}
