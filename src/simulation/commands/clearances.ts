import { explicitHold } from '../pilot-reports.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type {
  Aircraft,
  CommandIntent,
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
import { candidateActions, commandAuthorityError } from './authority.ts';
import { createSurfacePlans, crossingTarget } from './surface-plans.ts';

// Allow time to change frequencies even when handed off at the hold line.
const GROUND_RETURN_SECONDS = 8;

export function createClearances(
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: ReturnType<typeof createRunwayExits>,
  traffic: ReturnType<typeof createTraffic>,
  events: Pick<
    ReturnType<typeof createTowerEvents>,
    'info' | 'radioCue' | 'startGoAround' | 'groundReadback' | 'groundCheckIn'
  >,
  clearOfApronTraffic: ReturnType<
    typeof createGroundSpacing
  >['clearOfApronTraffic'],
) {
  const { lane, lineEntry, tracedExits } = geometry;
  const { arrivalLeg, feasibleExits, namedExit, usedExit } = exits;
  const { info, radioCue, startGoAround, groundReadback, groundCheckIn } =
    events;
  const { groundDepartures, activeRunway, continueGroundTaxi } = traffic;
  const {
    departureCrossings,
    surfacePlanError,
    advanceSurfacePlan,
    resumeSurfacePlan,
  } = createSurfacePlans(
    exits,
    groundDepartures,
    events,
    commandError,
    applyCommand,
    activeRunway,
  );
  const ground = createGroundClearances(
    traffic,
    clearOfApronTraffic,
    taxiToApron,
    startCrossing,
  );

  function taxiToApron(p: Aircraft) {
    const exit = usedExit(p);
    if (!exit) throw new Error('Missing runway exit for ' + p.id);
    p.motion.route.push(...exit.ground);
    if (!p.arrivalStand) return;
    if (!exit.name) throw new Error('Unnamed exit for ' + p.id);
    const arrival = geometry.groundArrival(p.rwy, exit.name, p.arrivalStand);
    const r = lane(p.rwy);
    const afterExit = arrival.taxi
      .slice(1)
      .map((point) => geometry.worldToLocal(r, point));
    p.motion.route.push(...afterExit);
    p.arrivalTaxi = { afterExit: afterExit.length, parking: arrival.parking };
  }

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
    return candidateActions(p).filter((action) => !commandError(p, action));
  }
  function actionOptions(p: Aircraft): CommandIntent[] {
    const options: CommandIntent[] = ground.options(p);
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
    return options;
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
    if ('action' in intent && !isGroundDispatch(intent)) {
      if (intent.runway && intent.runway !== p.rwy)
        return { error: p.id + ' is assigned runway ' + p.rwy + '.' };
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
    const before = p.manualGround ? { ...p } : undefined;
    const result = applyIntent(s, p, intent);
    if (!result.error) {
      if (before) reportGroundCommand(s, p, before, intent);
      const log = s.recording;
      log.commands.push({
        tick: log.ticks,
        id,
        intent: structuredClone(intent),
      });
    }
    return result;
  }
  function reportGroundCommand(
    s: Shift,
    p: Aircraft,
    before: Aircraft,
    intent: CommandIntent,
  ) {
    if (isGroundDispatch(intent)) groundReadback(s, before, intent);
    if (p.groundRequest && before.groundRequest !== p.groundRequest)
      groundCheckIn(s, p);
    else if ('action' in intent && intent.action === 'contactTower')
      groundCheckIn(s, p);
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
  ): CommandResult {
    if (isGroundDispatch(intent)) return ground.apply(s, p, intent);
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
  function transferGround(s: Shift, p: Aircraft, quiet: boolean) {
    p.groundHandoff = true;
    p.controller = 'ground';
    if (p.manualGround) {
      if (!p.arrival && p.groundLeg !== undefined)
        continueGroundTaxi(p, p.groundLeg + 1);
      else if (!p.nextCrossingRunway) p.groundRequest = 'taxi';
      else if (p.phase === 'holdingCross') p.groundRequest = 'crossing';
    } else if (p.nextCrossingRunway)
      p.towerReturnAt = s.t + GROUND_RETURN_SECONDS;
    const m = quiet ? null : radioCue(s, p, 'ground', 'clearance');
    if (p.arrival && p.phase !== 'holdingCross') p.phase = 'taxi';
    if (!p.manualGround && !p.nextCrossingRunway) taxiToApron(p);
    return { text: m?.text || 'Ground has the aircraft.' };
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
    const target = crossingTarget(p);
    if (
      a === 'hold' &&
      target &&
      (p.holdShortRunway ||
        (p.arrival && ['vacated', 'holdingCross'].includes(p.phase)))
    ) {
      const m = radioCue(s, p, 'hold', 'clearance', undefined, target);
      explicitHold(p, target);
      if (m && p.phase === 'vacated') p.acknowledgedHold = target;
      return {
        text: m?.text || 'Holding short of runway ' + target + '.',
      };
    }
    const r = lane(p.rwy),
      q = p.motion;
    if (a === 'cross') {
      startCrossing(p);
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
    if (a === 'hold') {
      explicitHold(p, p.rwy);
      cue = 'hold';
    }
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
    if (a === 'handoffGround') return transferGround(s, p, quiet);
    const m = cue && !quiet ? radioCue(s, p, cue, 'clearance') : null;
    return { text: m?.text || 'Command applied.' };
  }

  return {
    issue,
    execute,
    executeAutomatic,
    clearance,
    command,
    available,
    actionOptions,
    resumeSurfacePlan,
  };
}
