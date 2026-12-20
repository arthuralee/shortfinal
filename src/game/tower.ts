import { recordStep } from './replay.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Motion,
  ParsedClearance,
  Point,
  Shift,
  SurfaceAction,
} from './types.ts';

import type { Mission } from './scenario.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import { createTraffic, onGround, pathsConflict } from './traffic.ts';
import { isSurfaceAction, parseSurface } from './surface-clearance.ts';
import {
  advanceAircraft,
  GLIDESLOPE,
  groundTurnSpeed,
  MIN_SEPARATION,
  PUSHBACK_SPEED,
  resolveMotionTransitions,
  stoppingSpeed,
  SURFACE_SPACING,
} from './aircraft-dynamics.ts';
import { pilotMessage } from '../radio/pilot-radio.ts';
import type { PilotDialogue, PilotSituation } from '../radio/types.ts';
import {
  parse as sharedParse,
  resolveRadioCorrection,
  normalizeTowerAddress,
  radioAddress,
} from './phraseology.ts';

type AircraftSnapshot = Readonly<
  Pick<
    Aircraft,
    | 'id'
    | 'rwy'
    | 'arrival'
    | 'arrivalCrossingIndex'
    | 'controller'
    | 'crossingRequest'
    | 'nextCrossingRunway'
    | 'phase'
    | 'x'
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
type ExitMotion = Pick<AircraftSnapshot['motion'], 'x' | 'spd' | 'perf'>;

const aircraftOrder = (a: Pick<Aircraft, 'id'>, b: Pick<Aircraft, 'id'>) =>
  a.id < b.id ? -1 : Number(a.id > b.id);

function aircraftSnapshot(p: Aircraft): AircraftSnapshot {
  const { id, rwy, arrival, phase, x, z, requestedExit, exitName, runwayExit } =
    p;
  const q = p.motion;
  return {
    id,
    rwy,
    arrival,
    arrivalCrossingIndex: p.arrivalCrossingIndex,
    controller: p.controller,
    crossingRequest: p.crossingRequest,
    nextCrossingRunway: p.nextCrossingRunway,
    phase,
    x,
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

export function createTower(mission: Mission) {
  const { airport, active } = mission;
  const { directions } = airport;
  const geometry = createAirportGeometry(airport);
  const { fresh, admitTraffic, continueGroundTaxi, groundDepartures, sync } =
    createTraffic(mission, geometry);
  const {
    lane,
    localToWorld,
    worldToLocal,
    tracedExits,
    lineEntry,
    arrivalExits,
    protectedArea,
    onRunway,
    samePavement,
    taxiPaths,
  } = geometry;
  const LINEUP_SPEED = 9;
  const RUNWAY_CLEAR_HEIGHT = 17;
  const SHORT_FINAL_CHECK = 330;
  const EXIT_SPEED_TOLERANCE = 0.15;
  const takeoffControl = (q: Aircraft['motion']) => ({
    mode: 'accelerate',
    speed: q.perf.rotation + 12,
    acceleration: q.perf.takeoffAccel,
    climbAbove: q.perf.rotation,
    climb: q.perf.climb,
  });
  const goAroundControl = (q: Aircraft['motion']) => ({
    mode: 'straight',
    speed: Math.max(q.perf.approach + 12, q.perf.rotation + 5),
    acceleration: q.perf.takeoffAccel * 0.75,
    climb: q.perf.climb,
  });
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
  type Exit = ReturnType<typeof arrivalExits>[number];
  type ExitDecision = { route: Exit; open: boolean };
  const usedExit = (p: Pick<Aircraft, 'rwy' | 'exitName' | 'runwayExit'>) =>
    exits
      .get(p.rwy)
      .find((route) =>
        p.exitName
          ? route.name === p.exitName
          : route.exit[0][0] === p.runwayExit,
      );
  const arrivalLeg = (p: Aircraft) =>
    usedExit(p)?.crossings[p.arrivalCrossingIndex ?? 0];
  function crossingExitPath(p: Aircraft | AircraftSnapshot) {
    const route = usedExit(p);
    const index = p.arrivalCrossingIndex ?? 0;
    const leg = route?.crossings[index];
    if (!leg) return [];
    return [
      leg.points.at(-1),
      ...leg.after,
      ...(route.crossings[index + 1] ? [] : route.ground),
    ].map((point) => localToWorld(lane(p.rwy), point));
  }
  function clearOfApronTraffic(
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    const path = crossingExitPath(p);
    return !planes.some((o) => {
      if (o.id === p.id || !o.arrival) return false;
      const apronTaxi =
        (o.phase === 'taxi' || o.phase === 'vacated') && !o.nextCrossingRunway;
      const crossingHasPriority =
        o.phase === 'crossing' ||
        (o.phase === 'holdingCross' &&
          o.controller === 'ground' &&
          (o.crossingRequest || aircraftOrder(o, p) < 0));
      if (!apronTaxi && !crossingHasPriority) return false;
      const otherPath = apronTaxi
        ? [
            [o.x, o.z] as Point,
            ...o.motion.route.map((point) => localToWorld(lane(o.rwy), point)),
          ]
        : crossingExitPath(o);
      return pathsConflict(path, otherPath);
    });
  }
  const namedExit = (p: Aircraft, name: string) =>
    tracedExits[p.rwy].find((route) => route.name === name);
  const onExitTaxiway = (p: Pick<Aircraft, 'arrival' | 'phase'>) =>
    p.arrival &&
    ['exiting', 'vacated', 'holdingCross', 'crossing', 'taxi'].includes(
      p.phase,
    );
  function exitSpeed(q: ExitMotion, route: Exit) {
    const [x, z] = route.exit[0];
    const next = route.exit.find(([u, v]) => u !== x || v !== z) ?? [x, z];
    return groundTurnSpeed(q.perf.exitSpeed, -1, 0, next[0] - x, next[1] - z);
  }
  function canMakeExit(q: ExitMotion, route: Exit) {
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
  const feasibleExits = (runway: string, motion: ExitMotion) =>
    exits.get(runway).filter((route) => canMakeExit(motion, route));

  function exitRefusal(p: Aircraft, name: string) {
    if (
      commandAuthorityError(p, 'exit') ||
      !candidateActions(p).includes('exit')
    )
      return;
    const route = namedExit(p, name);
    if (!route || canMakeExit(p.motion, route)) return;
    const alternative = feasibleExits(p.rwy, p.motion).find(
      ({ name }) => name,
    )?.name;
    return { exit: name, ...(alternative ? { alternative } : {}) };
  }
  const exitResource = (route: Exit) => route.resource ?? route;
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
    const taxiing = planes.filter(onExitTaxiway);
    const occupied = new Map<string | Exit, Exit | null>();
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
    const granted = new Set<string | Exit>();
    for (const { p, preferred, options } of requests) {
      const r = lane(p.rwy);
      const entranceClear = (route: Exit) => {
        if (granted.has(exitResource(route))) return false;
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
    s.recording.activated = true;
    info(s, mission.intro);
    for (const p of Object.values(s.planes).sort(aircraftOrder))
      if (p.controller === 'tower' && p.phase !== 'taxiIn')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
  }
  function requestGroundCrossing(s: Shift, p: Aircraft, runway: string) {
    p.crossingRequest = p.holdShortRunway = runway;
    const reportHold = shouldReportHold(p, runway);
    if (p.arrival)
      info(
        s,
        'Ground requests crossing runway ' +
          runway +
          ' for ' +
          (p.callsign ?? p.id) +
          '.',
        p.id,
        'request',
      );
    else if (reportHold)
      radioCue(s, p, 'departureCheckIn', 'request', undefined, runway);
  }
  function commandAuthorityError(p: Aircraft, action: string) {
    if (p.controller !== 'ground') return;
    if (
      p.phase === 'holdingCross' &&
      p.crossingRequest &&
      ['cross', 'hold'].includes(action)
    )
      return;
    if (action === 'handoffGround' && p.groundHandoff)
      return 'Already on ground frequency.';
    return 'Aircraft is still with Ground.';
  }
  function candidateActions(p: Aircraft): string[] {
    if (!p) return [];
    if (p.controller === 'ground')
      return p.phase === 'holdingCross' && p.crossingRequest
        ? ['cross', 'hold']
        : [];
    if (p.holdShortRunway) return ['cross', 'hold'];
    return (
      {
        final: p.clear === 'land' ? ['around'] : ['land', 'continue', 'around'],
        holding: ['lineup', 'takeoff', 'hold'],
        lined: ['takeoff'],
        rolling: p.arrival ? ['exit'] : [],
        vacated: p.nextCrossingRunway
          ? ['handoffGround', 'cross', 'hold']
          : ['handoffGround'],
        holdingCross: ['cross', 'hold', 'handoffGround'],
        airborne: p.arrival ? [] : ['handoff'],
        goaround:
          p.arrival && p.motion.y >= RUNWAY_CLEAR_HEIGHT ? ['handoff'] : [],
      }[p.phase] || []
    );
  }
  function available(p: Aircraft) {
    return candidateActions(p).filter((action) => !commandError(p, action));
  }
  function actionOptions(p: Aircraft): CommandIntent[] {
    const options: CommandIntent[] = [];
    const addPlan = (actions: SurfaceAction[]) => {
      if (!surfacePlanError(p, actions)) options.push({ actions });
    };
    function addArrivalPlans(prefix: SurfaceAction[], crossings: string[]) {
      addPlan([...prefix, { action: 'handoffGround' }]);
      for (const runway of crossings) {
        addPlan([...prefix, { action: 'hold', runway }]);
        prefix = [...prefix, { action: 'cross', runway }];
        addPlan(prefix);
        addPlan([...prefix, { action: 'handoffGround' }]);
      }
    }
    for (const action of available(p)) {
      if (action === 'exit') {
        addPlan([{ action, exit: 'when able' }]);
        for (const route of tracedExits[p.rwy]) {
          if (!route.name || commandError(p, action, route.name)) continue;
          const prefix: SurfaceAction[] = [{ action, exit: route.name }];
          addPlan(prefix);
          addArrivalPlans(
            prefix,
            route.crossings.map(({ runway }) => runway),
          );
        }
      } else if (
        action === 'cross' ||
        action === 'hold' ||
        action === 'handoffGround'
      ) {
        const runway = crossingTarget(p) ?? p.rwy;
        const step: SurfaceAction =
          action === 'handoffGround' ? { action } : { action, runway };
        addPlan([step]);
        if (action === 'cross') {
          if (p.arrival) {
            const remaining =
              usedExit(p)?.crossings.slice((p.arrivalCrossingIndex ?? 0) + 1) ??
              [];
            addArrivalPlans(
              [step],
              remaining.map(({ runway }) => runway),
            );
          } else {
            const hold =
              groundDepartures.get(p.id)?.legs[p.groundLeg + 2]?.runway ??
              p.rwy;
            addPlan([step, { action: 'hold', runway: hold }]);
          }
        }
      } else options.push({ action, runway: p.rwy });
    }
    return options;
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
      !p ||
      (p.controller !== 'tower' && !p.crossingRequest) ||
      ['departed', 'resequence', 'parked'].includes(p.phase)
    )
      return null;
    const nextExit =
      p.phase === 'rolling' && p.arrival
        ? feasibleExits(p.rwy, p.motion).find((route) => route.name)?.name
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
      true,
    );
    if (corrected.error) return corrected;
    text = normalizeTowerAddress(corrected.text, planes, address);
    const surface = parseSurface(text, planes, airport.groundFrequency);
    if (surface) return surface;
    const c = sharedParse(
      text.replace(handoff, '$1 departure'),
      planes,
      'tower',
      airport.departureFrequency,
    );
    if (c.error) return c;
    if (addressedPilot(text, planes) !== c.id)
      return { error: 'Say again, with the full callsign.' };
    const p = planes[c.id];
    if (!p) return { error: 'Say again, with the full callsign.' };
    if (c.runway && c.runway !== p.rwy) {
      return { error: p.id + ' is assigned runway ' + p.rwy + '.' };
    }
    if (['land', 'lineup', 'takeoff'].includes(c.action) && !c.runway)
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
  function previewReadback(s: Shift, text: string) {
    const parsed = parse(text, s.planes);
    const { id } = parsed;
    if (parsed.error || !s.planes[id]) return;
    // Commands affect only the addressed aircraft and shift counters. Keep the
    // rest of the fleet, flight schedule and replay out of speculative work.
    const preview: Shift = {
      mode: s.mode,
      t: s.t,
      moved: s.moved,
      score: s.score,
      conflicts: s.conflicts,
      activeConflict: s.activeConflict,
      finished: s.finished,
      planes: { [id]: structuredClone(s.planes[id]) },
      events: [],
    };
    if (!transmit(preview, text, parsed).error)
      return preview.events.find(
        (e) => e.radio && e.id === id && e.kind === 'clearance',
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
    const result = issue(
      s,
      id,
      parsed.actions
        ? { actions: parsed.actions }
        : {
            action: parsed.action,
            destination: parsed.destination,
            runway: parsed.runway,
          },
    );
    return { parsed, id, ...result };
  }
  function issue(s: Shift, id: string, intent: CommandIntent): CommandResult {
    const result = execute(s, id, intent);
    if (result.exitRefusal)
      radioCue(s, s.planes[id], 'unableExit', 'reply', 'exit-unreachable');
    if (result.error) info(s, result.error, id, 'advisory');
    return result;
  }
  function execute(s: Shift, id: string, intent: CommandIntent): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished) return { error: 'Unable in our current position.' };
    if ('action' in intent && intent.runway && intent.runway !== p.rwy)
      return { error: p.id + ' is assigned runway ' + p.rwy + '.' };
    if ('action' in intent) {
      const { action, destination } = intent;
      if (action === 'exit')
        intent = { actions: [{ action, exit: destination ?? 'when able' }] };
      else if (action === 'hold' || action === 'cross')
        intent = {
          actions: [
            { action, runway: destination ?? crossingTarget(p) ?? p.rwy },
          ],
        };
      else if (action === 'handoffGround') intent = { actions: [{ action }] };
      else
        intent = {
          action,
          runway: p.rwy,
          ...(destination !== undefined ? { destination } : {}),
        };
    }
    const result = applyIntent(s, p, intent);
    if (!result.error && s.recording) {
      const log = s.recording;
      log.commands.push({
        tick: log.ticks,
        id,
        intent: structuredClone(intent),
      });
    }
    return result;
  }
  function applyIntent(
    s: Shift,
    p: Aircraft,
    intent: CommandIntent,
  ): CommandResult {
    if ('action' in intent)
      return applyCommand(s, p.id, intent.action, intent.destination);
    const error = surfacePlanError(p, intent.actions);
    if (error) {
      const first = intent.actions?.[0];
      const refusal =
        first?.action === 'exit' ? exitRefusal(p, first.exit) : undefined;
      return refusal ? { error, exitRefusal: refusal } : { error };
    }
    return advanceSurfacePlan(s, p, structuredClone(intent.actions));
  }
  function clearance(
    s: Shift,
    id: string,
    actions: SurfaceAction[],
  ): CommandResult {
    return execute(s, id, { actions });
  }
  function command(
    s: Shift,
    id: string,
    action: string,
    destination?: string,
  ): CommandResult {
    return execute(s, id, { action, destination });
  }
  function surfacePlanError(p: Aircraft, actions: SurfaceAction[]) {
    if (
      !Array.isArray(actions) ||
      !actions.length ||
      !actions.every(isSurfaceAction)
    )
      return 'Unable in our current position.';
    const first = actions[0];
    const error = commandError(p, first.action, first.exit ?? first.runway);
    if (error) return error;
    let plannedCrossings =
      usedExit(p)?.crossings.slice(p.arrivalCrossingIndex ?? 0) ?? [];
    let crossingLink = crossingTarget(p);
    let node =
      p.phase === 'holding'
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
    for (const [index, a] of actions.entries()) {
      if (index > 0 && p.controller === 'ground' && a.action !== 'hold')
        return 'Wait for a runway crossing request from Ground.';
      if (stop)
        return 'Unable, the hold-short limit must be resolved before continuing.';
      if (a.action === 'exit') {
        if (node !== 'rollout')
          return 'Unable to exit from our current position.';
        if (a.exit && a.exit !== 'when able') {
          plannedCrossings = namedExit(p, a.exit).crossings;
        } else {
          const options = feasibleExits(p.rwy, p.motion);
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
            return 'Say again with a taxiway for the crossing or hold instruction.';
        }
        crossingLink = plannedCrossings[0]?.runway;
        node = crossingLink ? 'nearCrossing' : 'clear';
      } else if (a.action === 'cross') {
        if (node !== 'nearCrossing' || a.runway !== crossingLink)
          return (
            'Unable, no modeled crossing from our position to runway ' +
            a.runway +
            '.'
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
          return (
            'Unable, no modeled hold point from our position for runway ' +
            a.runway +
            '.'
          );
        stop = next;
      } else if (a.action === 'handoffGround') {
        if (!p.arrival || !['nearCrossing', 'clear'].includes(node))
          return 'Wait until the arrival is clear of the runway.';
        node = 'ground';
      } else return 'Unable, instruction not supported.';
    }
  }
  function advanceSurfacePlan(s, p, actions, quiet = false) {
    const [step, ...remaining] = actions;
    if (!step) return { text: 'Clearance complete.' };
    const next =
      step.action === 'cross' && remaining.length === 1 ? remaining[0] : null;
    const holdRunway = next?.action === 'hold' ? next.runway : undefined;
    const combined = next?.action === 'handoffGround' || !!holdRunway;
    const r = applyCommand(s, p.id, step.action, step.exit ?? step.runway, {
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
      if (remaining.length) p.surfacePlan = remaining;
      else delete p.surfacePlan;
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
  const departureCrossing = (p: Aircraft) =>
    p.holdShortRunway && groundDepartures.get(p.id)?.legs[p.groundLeg];
  function commandError(p: Aircraft, a: string, destination?: string) {
    const authority = commandAuthorityError(p, a);
    if (authority) return authority;
    if (a === 'handoffGround' && p.groundHandoff)
      return 'Already on ground frequency.';
    if (
      a === 'handoffGround' &&
      ['rolling', 'exiting', 'runwaystop'].includes(p.phase)
    )
      return 'Wait until the arrival is clear of the runway.';
    if (!candidateActions(p).includes(a))
      return 'Unable in our current position.';
    if (a === 'exit' && destination && destination !== 'when able') {
      const route = namedExit(p, destination);
      if (!route)
        return 'Unable, that exit is not modeled for runway ' + p.rwy + '.';
      const refusal = exitRefusal(p, destination);
      if (refusal) {
        const reason =
          route.exit[0][0] > p.motion.x
            ? 'Unable, we have passed taxiway ' + destination + '.'
            : 'Unable to make taxiway ' +
              destination +
              ' from our current position.';
        return refusal.alternative
          ? reason + ' We can make taxiway ' + refusal.alternative + '.'
          : reason;
      }
    }
    if (a === 'hold') {
      const target = crossingTarget(p) ?? p.rwy;
      if (destination && destination !== target)
        return 'Unable, our next hold is runway ' + target + '.';
    }
    if (a === 'cross') {
      const target = crossingTarget(p);
      if (destination && destination !== target)
        return (
          'Unable, no modeled crossing from our position to runway ' +
          destination +
          '.'
        );
      if (
        !target ||
        !(departureCrossing(p)?.points ?? arrivalLeg(p)?.points)?.length
      )
        return 'Unable, no modeled crossing from our position.';
    }
  }
  function applyCommand(
    s: Shift,
    id: string,
    a: string,
    destination?: string,
    { quiet = false } = {},
  ): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished) return { error: 'Unable in our current position.' };
    const error = commandError(p, a, destination);
    if (error) return { error };
    if (a === 'exit') {
      if (!destination || destination === 'when able') {
        delete p.requestedExit;
        return { text: 'Exit when able; continuing rollout.' };
      }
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
      const m = radioCue(s, p, 'hold', 'clearance', undefined, target);
      if (m && p.phase === 'vacated') p.acknowledgedHold = target;
      return {
        text: m?.text || 'Holding short of runway ' + target + '.',
      };
    }
    const r = lane(p.rwy),
      q = p.motion;
    if (a === 'cross') {
      const target = crossingTarget(p);
      const departureLeg = departureCrossing(p);
      const route = departureLeg?.points ?? arrivalLeg(p)?.points;
      if (departureLeg) q.route = [...route];
      else q.route.push(...route);
      p.phase = 'crossing';
      p.crossingRunway = target;
      delete p.holdShortRunway;
      delete p.crossingRequest;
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
      p.groundHandoff = true;
      p.controller = 'ground';
      const m = quiet ? null : radioCue(s, p, 'ground', 'clearance');
      if (p.phase === 'holdingCross') {
        return { text: m?.text || 'Ground has the aircraft.' };
      }
      p.phase = 'taxi';
      if (!p.nextCrossingRunway) q.route.push(...usedExit(p).ground);
      return { text: m?.text || 'Ground has the aircraft.' };
    }
    const m = cue && !quiet ? radioCue(s, p, cue, 'clearance') : null;
    return { text: m?.text || 'Command applied.' };
  }
  function trafficAhead(
    planes: readonly AircraftSnapshot[],
    p: AircraftSnapshot,
  ) {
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
        o.id === p.id ||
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
    planes: readonly AircraftSnapshot[],
    p: Aircraft,
    r: ReturnType<typeof lane>,
    sharesSurface: (other: AircraftSnapshot) => boolean,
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
      if (o.id === p.id || !sharesSurface(o)) continue;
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
  // Look ahead at apron merges: yield before the common pavement, not
  // nose-to-nose at the existing surface-spacing limit. The closer aircraft
  // has priority (stable id breaks ties). Runway crossings are still handled
  // exclusively by the runway clearance/occupancy rules.
  const MERGE_LOOKAHEAD = 220;
  function departureMergeLimits(planes: readonly AircraftSnapshot[]) {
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
    s: Shift,
    p: Aircraft,
    dt: number,
    distance: number,
    planes: readonly AircraftSnapshot[],
    mergeLimit = Infinity,
    arrivalExit?: ExitDecision,
  ) {
    const r = lane(p.rwy),
      q = p.motion;
    let out;
    const advance = (control) => advanceAircraft(q, control, dt);
    const taxiArrival = () =>
      advance({
        mode: 'ground',
        speed: q.perf.taxi,
        cornering: true,
        trafficDistance: distance,
        stopDistance: surfaceStopDistance(planes, p, r, onExitTaxiway),
      });
    const taxiDeparture = (push: boolean) =>
      advance({
        mode: 'ground',
        speed: push ? PUSHBACK_SPEED : q.perf.taxi,
        push,
        cornering: true,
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
          slope: GLIDESLOPE,
          speed: q.perf.approach,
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
        advance(goAroundControl(q));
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
          if (target) requestGroundCrossing(s, p, target);
        }
        break;
      case 'turning':
        out = advance({
          mode: 'ground',
          speed: Math.min(LINEUP_SPEED, q.perf.taxi),
          cornering: true,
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
          if (p.requestedExit && p.requestedExit !== arrivalExit?.route.name) {
            info(
              s,
              'Missed taxiway ' + p.requestedExit + '. Continuing rollout.',
              p.id,
              'advisory',
            );
            delete p.requestedExit;
            delete p.surfacePlan;
            delete p.surfacePlanAcknowledged;
          }
          if (!arrivalExit) {
            delete p.exitName;
            delete p.runwayExit;
            advance({ mode: 'rollout', speed: 0 });
            if (q.spd === 0) {
              p.phase = 'runwaystop';
              const reason =
                q.x < 0
                  ? 'Aircraft overran runway '
                  : 'Aircraft stopped on runway ';
              info(s, reason + p.rwy + '.', p.id, 'alert');
            }
            break;
          }
          const { route, open } = arrivalExit;
          const exit = route.exit[0][0];
          const turnSpeed = exitSpeed(q, route);
          p.exitName = route.name;
          p.runwayExit = exit;
          const waypoint = open
            ? exit
            : Math.max(
                exit,
                q.x -
                  surfaceStopDistance(planes, p, r, onExitTaxiway, [exit, 0]),
              );
          // Check the braking limit at the end of a coasting step. Otherwise
          // a long tick can carry the aircraft past the last braking point.
          const target = stoppingSpeed(
            q.perf.brake,
            q.x - waypoint - q.spd * dt,
            open ? turnSpeed : 0,
          );
          out = advance({
            mode: 'rollout',
            speed: Math.min(open ? Math.max(q.spd, turnSpeed) : q.spd, target),
            acceleration: Math.min(1.65, q.perf.takeoffAccel * 0.65),
            waypoint,
            waypointSpeed: open ? turnSpeed + EXIT_SPEED_TOLERANCE : 0,
          });
          if (out.reachedWaypoint && open) {
            p.phase = 'exiting';
            p.nextCrossingRunway = route.crossings[0]?.runway;
            q.transferGroundSpeed = true;
            q.route = route.exit.slice(1);
            if (!route.name) p.skipped = exit === r.lateExit;
          }
        }
        break;
      case 'holdingCross':
        if (
          p.arrival &&
          p.controller === 'ground' &&
          !p.crossingRequest &&
          clearOfApronTraffic(p, planes)
        )
          requestGroundCrossing(s, p, p.nextCrossingRunway);
        break;
      case 'crossing':
        out = p.groundLeg === undefined ? taxiArrival() : taxiDeparture(false);
        if (out.routeDone) {
          if (p.groundLeg !== undefined) {
            info(s, 'Runway ' + p.crossingRunway + ' crossed and clear.', p.id);
            delete p.crossingRunway;
            delete p.surfacePlan;
            continueGroundTaxi(p, p.groundLeg + 1);
            break;
          }
          p.phase = p.controller === 'ground' ? 'taxi' : 'vacated';
          p.crossedRunway = p.crossingRunway;
          info(s, 'Runway ' + p.crossedRunway + ' crossed and clear.', p.id);
          delete p.crossingRunway;
          q.route = [...arrivalLeg(p).after];
          p.arrivalCrossingIndex = (p.arrivalCrossingIndex ?? 0) + 1;
          p.nextCrossingRunway = arrivalLeg(p)?.runway;
          if (p.phase === 'taxi' && !p.nextCrossingRunway)
            q.route.push(...usedExit(p).ground);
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
        if (
          ['vacated', 'taxi'].includes(p.phase) &&
          p.nextCrossingRunway &&
          out.routeDone
        ) {
          p.phase = 'holdingCross';
          if (
            p.controller === 'tower' &&
            shouldReportHold(p, p.nextCrossingRunway)
          )
            info(
              s,
              'Holding short of runway ' + p.nextCrossingRunway + '.',
              p.id,
            );
        }
        if (p.phase === 'taxi' && out.routeDone && !q.route.length) {
          p.phase = 'parked';
          s.moved++;
          s.score += 100;
          info(s, 'Aircraft reached the apron.', p.id);
        }
        break;
      case 'airborne':
      case 'departed':
        if (p.missedApproach) advance(goAroundControl(q));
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
    let closest: [Aircraft, Aircraft] | undefined;
    let minSquared = MIN_SEPARATION ** 2;
    for (let i = 0; i < planes.length; i++) {
      const a = planes[i];
      for (let j = i + 1; j < planes.length; j++) {
        const b = planes[j];
        const squared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        if (squared < minSquared) {
          closest = [a, b];
          minSquared = squared;
        }
      }
    }
    if (!closest) return;
    const [a, b] = closest;
    const distance = Math.sqrt(minSquared);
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
  }
  function step(s: Shift, dt: number) {
    if (s.finished) return;
    recordStep(s.recording, dt);
    s.t = Math.min(s.shiftDuration, s.t + dt);
    s.activeConflict = false;
    for (const p of admitTraffic(s).sort(aircraftOrder))
      radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
    const ps = Object.values(s.planes)
      .filter(
        (p) => p.phase !== 'parked' && (p.phase !== 'departed' || p.y < 1500),
      )
      .sort(aircraftOrder);
    // Motion updates preserve aircraft identity. Every observation of another
    // aircraft during movement uses its position and route at tick start.
    const snapshot = ps.map(aircraftSnapshot);
    const mergeLimits = departureMergeLimits(snapshot);
    const exitDecisions = allocateExits(snapshot);
    const tick: Shift = { ...s, events: [] };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      stepPlane(
        tick,
        p,
        Math.min(dt, s.t - p.due),
        trafficAhead(snapshot, snapshot[i]),
        snapshot,
        mergeLimits.get(p.id),
        exitDecisions.get(p.id),
      );
    }
    s.score = tick.score;
    s.moved = tick.moved;
    for (const e of tick.events) s.events.push(e);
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
    previewReadback,
    transmit,
    addressedPilot,
    pilotSituation,
    clearance,
    command,
    execute,
    issue,
    step,
    occupied,
    taxiPaths,
    available,
    actionOptions,
  };
}
