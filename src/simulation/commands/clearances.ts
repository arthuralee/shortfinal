import { paceReadbackKey } from '../../radio/phraseology/pace.ts';
import { canKeepApproachSpeed } from '../movement/pace.ts';
import { applyTowerPace, isPaceAction } from './pace.ts';
import { beginTakeoffRoll } from '../crew.ts';
import { arrivalPaths } from '../ground/arrival-paths.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandOption,
  CommandResult,
  Shift,
  SurfaceAction,
} from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { createTraffic } from '../ground/traffic.ts';
import { isGroundDispatch } from '../ground/dispatch.ts';
import { createGroundClearances } from '../ground/clearances.ts';
import type { createGroundSpacing } from '../ground/spacing.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import { canMakeExit } from '../runway-operations/exits.ts';
import {
  awaitingChecks,
  candidateActions,
  commandAuthorityError,
} from './authority.ts';
import {
  applyCancellation,
  canCancelActiveTakeoff,
  cancelPending,
  pendingFor,
  heldTaxiBeforeReadback,
  isCancellation,
  pendingCancellationOptions,
  restoreHeldTaxi,
} from './amendments.ts';
import { normalizeIntent } from './normalize-intent.ts';
import { createSurfacePlans, crossingTarget } from './surface-plans.ts';

// Allow time to change frequencies even when handed off at the hold line.
const GROUND_RETURN_SECONDS = 8;

export function createClearances(
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: ReturnType<typeof createRunwayExits>,
  traffic: ReturnType<typeof createTraffic>,
  events: Pick<
    ReturnType<typeof createTowerEvents>,
    | 'info'
    | 'surfaceReadback'
    | 'radioCue'
    | 'startGoAround'
    | 'groundReadback'
    | 'groundCheckIn'
    | 'refusal'
  >,
  spacing: ReturnType<typeof createGroundSpacing>,
) {
  const { lane, lineEntry, tracedExits } = geometry;
  const { arrivalLeg, feasibleExits, namedExit, usedExit } = exits;
  const { info, radioCue, startGoAround, groundReadback, groundCheckIn } =
    events;
  const { groundDepartures, activeRunway, continueGroundTaxi } = traffic;
  const {
    departureCrossings,
    surfacePlanError,
    acceptSurfacePlan,
    resumeSurfacePlan,
  } = createSurfacePlans(
    exits,
    groundDepartures,
    events,
    commandError,
    startCrossing,
    transferGround,
    activeRunway,
  );
  const inbound = arrivalPaths(geometry, exits);
  const ground = createGroundClearances(
    traffic,
    exits,
    spacing,
    inbound,
    startCrossing,
    geometry,
  );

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
  function available(p: Aircraft) {
    const actions = candidateActions(p).filter(
      (action) =>
        !commandError(p, action) ||
        (!p.willCallReady && awaitingChecks(p, action)),
    );
    if (canCancelActiveTakeoff(p)) actions.push('cancelTakeoff');
    return actions;
  }
  function actionOptions(p: Aircraft, s?: Shift): CommandOption[] {
    const options: CommandOption[] = ground.options(p, s);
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
          } else if (p.manualGround) {
            addPlan([step, { action: 'handoffGround' }]);
          } else {
            let prefix = [step];
            for (const runway of departureCrossings(p).slice(1)) {
              addPlan([...prefix, { action: 'hold', runway }]);
              prefix = [...prefix, { action: 'cross', runway }];
              addPlan(prefix);
            }
            addPlan([...prefix, { action: 'hold', runway: p.rwy }]);
          }
        }
      } else options.push({ action, runway: p.rwy });
    }
    if (s) options.push(...pendingCancellationOptions(s, p));
    return options;
  }
  function issue(
    s: Shift,
    id: string,
    intent: CommandIntent,
    waitForReadback = false,
  ): CommandResult {
    const result = execute(s, id, intent, waitForReadback ? null : undefined);
    if (result.error) return events.refusal(s, id, intent, result);
    return result;
  }
  function execute(
    s: Shift,
    id: string,
    intent: CommandIntent,
    readbackTick?: number | null,
  ): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished) return { error: 'Unable in our current position.' };
    if (isCancellation(intent) && !intent.pace)
      return applyCancellation(s, p, intent, events);
    const normalized = normalizeIntent(s, p, intent);
    if ('error' in normalized) return normalized;
    intent = normalized;
    const log = s.recording;
    const command = { tick: log.ticks, id, intent: structuredClone(intent) };
    if (readbackTick !== undefined) {
      const deferred = deferReadback(s, p, command, readbackTick);
      if (deferred) return deferred;
    }
    const result = applyPlayerIntent(s, p, intent, true);
    if (!result.error) {
      cancelPending(s, id);
      log.commands.push(command);
    }
    return result;
  }

  function deferReadback(
    s: Shift,
    p: Aircraft,
    command: Shift['recording']['commands'][number],
    readbackTick: number | null,
  ) {
    const { id, intent } = command;
    const log = s.recording;
    // Validate against current traffic, but publish only the pilot's reply.
    // The aircraft keeps flying its existing clearance during playback.
    const draft = structuredClone(p);
    const preview: Shift = {
      ...s,
      planes: { ...s.planes, [id]: draft },
      events: [],
    };
    const result = applyPlayerIntent(preview, draft, intent, true);
    if (result.error) return result;
    const reply = preview.events.find((e) => e.kind === 'clearance' && e.radio);
    if (reply) {
      s.events.push(reply);
      s.lastPilotCallAt = preview.lastPilotCallAt;
      const heldTaxi = heldTaxiBeforeReadback(s, p);
      cancelPending(s, id);
      if ('action' in intent && intent.action === 'taxi')
        p.pendingTaxi = {
          runway: intent.runway,
          destination: intent.destination,
        };
      (s.pendingReadbacks ??= []).push({
        command: log.commands.length,
        reply,
        ...(heldTaxi ? { heldTaxi } : {}),
      });
      log.commands.push({ ...command, readbackTick });
      return result;
    }
  }

  function releaseReadbacks(s: Shift) {
    for (const { command, heldTaxi } of s.pendingReadbacks ?? []) {
      const { id, intent, readbackTick } = s.recording.commands[command];
      if (readbackTick == null || readbackTick > s.recording.ticks) continue;
      cancelPending(s, id);
      const p = s.planes[id];
      if (!p) continue;
      const result = applyPlayerIntent(s, p, intent, false);
      if (result.error) {
        if ('action' in intent && intent.action === 'taxi')
          restoreHeldTaxi(p, heldTaxi);
        info(s, result.error, id, 'advisory');
        radioCue(s, p, 'unablePlan', 'reply', 'plan-blocked');
      }
    }
  }

  function applyPlayerIntent(
    s: Shift,
    p: Aircraft,
    intent: CommandIntent,
    readBack: boolean,
  ) {
    const before = p.manualGround ? { ...p } : undefined;
    const spoken =
      readBack && isGroundDispatch(intent)
        ? ground.spokenIntent(p, intent)
        : intent;
    const result = applyIntent(s, p, intent, readBack);
    if (!result.error && before) {
      if (readBack && isGroundDispatch(intent))
        groundReadback(s, before, spoken);
      if (
        (p.groundRequest && before.groundRequest !== p.groundRequest) ||
        ('action' in intent && intent.action === 'contactTower')
      )
        groundCheckIn(s, p);
    }
    return result;
  }
  function executeAutomatic(
    s: Shift,
    id: string,
    intent: CommandIntent,
  ): CommandResult {
    const p = s.planes[id];
    if (!p || s.finished) return { error: 'Unable in our current position.' };
    const before = p.groundRequest;
    const result = applyIntent(s, p, intent);
    if (!result.error && p.groundRequest && before !== p.groundRequest)
      groundCheckIn(s, p);
    return result;
  }
  function applyIntent(
    s: Shift,
    p: Aircraft,
    intent: CommandIntent,
    readBack = true,
  ): CommandResult {
    if (isGroundDispatch(intent)) return ground.apply(s, p, intent);
    if ('action' in intent) return applyCommand(s, p, intent, readBack);
    const result = acceptSurfacePlan(s, p, intent.actions, readBack);
    if (result.error) {
      const first = intent.actions?.[0];
      const refusal =
        first?.action === 'exit' ? exitRefusal(p, first.exit) : undefined;
      if (refusal) return { ...result, exitRefusal: refusal };
    }
    return result;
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
  const departureCrossing = (p: Aircraft) =>
    p.groundLeg === undefined
      ? undefined
      : groundDepartures.get(p.id, p.taxiRoute)?.legs[p.groundLeg];
  function crossingError(p: Aircraft, destination?: string) {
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
    if (p.manualGround && !activeRunway(target))
      return 'Ground handles crossings of inactive runways.';
  }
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
    if (a === 'cross') return crossingError(p, destination);
  }
  function startCrossing(p: Aircraft) {
    const target = crossingTarget(p);
    const departureLeg = departureCrossing(p);
    const route = departureLeg?.points ?? arrivalLeg(p)?.points;
    if (!route) throw new Error('Missing crossing route for ' + p.id);
    if (departureLeg) p.motion.route = [...route];
    else p.motion.route.push(...route);
    delete p.pilotWait;
    p.phase = 'crossing';
    p.crossingRunway = target;
    delete p.holdShortRunway;
    delete p.crossingRequest;
    delete p.acknowledgedHold;
  }
  function transferGround(
    s: Shift,
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    p.groundHandoff = true;
    p.controller = 'ground';
    if (p.manualGround) {
      if (!p.arrival && p.groundLeg !== undefined)
        continueGroundTaxi(p, p.groundLeg + 1);
      else if (!p.nextCrossingRunway) p.groundRequest = 'taxi';
      else if (p.phase === 'holdingCross') p.groundRequest = 'crossing';
    } else if (p.nextCrossingRunway)
      p.towerReturnAt = s.t + GROUND_RETURN_SECONDS;
    if (p.arrival && p.phase !== 'holdingCross') p.phase = 'taxi';
    if (p.arrival && !p.manualGround && !p.nextCrossingRunway)
      inbound.start(p, planes);
  }
  function applyCommand(
    s: Shift,
    p: Aircraft,
    {
      action: a,
      destination,
      runway,
      pace,
    }: Extract<CommandIntent, { action: string }>,
    readBack: boolean,
  ): CommandResult {
    if (isPaceAction(a) && destination !== undefined)
      return { error: 'Say again the full instruction.' };
    if (isPaceAction(a))
      return applyTowerPace(s, p, a, runway, readBack, radioCue);
    const error = commandError(p, a, destination);
    if (error) return { error };
    const r = lane(p.rwy),
      q = p.motion;
    let cue = null;
    if (pace === 'keepSpeedUp') {
      if (!canKeepApproachSpeed(p))
        return { error: 'Unable to keep our speed up this close to landing.' };
      p.keepApproachSpeed = true;
    }
    if (a === 'land') {
      p.clear = 'land';
      cue = 'land';
    }
    if (a === 'around') {
      const m = startGoAround(s, p, 'ordered', readBack);
      return { text: m?.text || 'Go-around started.' };
    }
    if (a === 'continue') cue = 'continue';
    if (a === 'lineup' || a === 'takeoff') {
      if (a === 'lineup') p.lineupAt = s.t;
      else delete p.lineupAt;
      p.clear = a;
      if (pace === 'immediate' || pace === 'minimumDelay')
        p.departureUrgency = pace;
      else if (a === 'lineup') delete p.departureUrgency;
      cue = a;
      if (p.phase === 'lined') {
        beginTakeoffRoll(s, p);
        q.spd = q.groundSpeed = 0;
      } else {
        p.phase = 'turning';
        q.route = lineEntry(r, p.departureSlot, p.departureEntry);
      }
    }
    if (a === 'handoff') {
      if (p.phase === 'goaround') {
        traffic.transferMissed(s, p);
        const m = readBack
          ? radioCue(s, p, 'missedDeparture', 'clearance', 'missed-approach')
          : null;
        return { text: m?.text || 'Missed approach transferred to departure.' };
      }
      p.phase = 'departed';
      p.controller = 'departure';
      s.moved++;
      s.score += 100;
      cue = 'departure';
    }
    const m =
      readBack && cue
        ? radioCue(s, p, paceReadbackKey(cue, pace), 'clearance')
        : null;
    return { text: m?.text || 'Command applied.' };
  }

  return {
    issue,
    execute,
    executeAutomatic,
    releaseReadbacks,
    clearance,
    command,
    available,
    actionOptions,
    resumeSurfacePlan,
    previewArrival: inbound.preview,
    previewAmendment: ground.previewAmendment,
  };
}
