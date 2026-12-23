import { explicitHold } from '../pilot-reports.ts';
import type {
  Aircraft,
  CommandResult,
  Shift,
  SurfaceAction,
} from '../types.ts';
import type { createTraffic } from '../ground/traffic.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type { createTowerEvents } from '../tower-events.ts';
import { isSurfaceAction } from './intents.ts';

export const crossingTarget = (p: Aircraft) =>
  p.holdShortRunway ?? p.nextCrossingRunway;

export function createSurfacePlans(
  exits: Pick<
    ReturnType<typeof createRunwayExits>,
    'feasibleExits' | 'namedExit' | 'usedExit'
  >,
  groundDepartures: ReturnType<typeof createTraffic>['groundDepartures'],
  events: Pick<ReturnType<typeof createTowerEvents>, 'info' | 'radioCue'>,
  commandError: (
    aircraft: Aircraft,
    action: string,
    destination?: string,
  ) => string | undefined,
  applyCommand: (
    shift: Shift,
    id: string,
    action: string,
    destination?: string,
    options?: { quiet?: boolean },
  ) => CommandResult,
  activeRunway: (runway: string) => boolean,
) {
  const { feasibleExits, namedExit, usedExit } = exits;
  const { info, radioCue } = events;

  function departureCrossings(p: Aircraft) {
    if (p.groundLeg === undefined) return [];
    return (
      groundDepartures.get(p.id, p.taxiRoute)?.legs.slice(p.groundLeg) ?? []
    ).flatMap(({ runway }) => (runway ? [runway] : []));
  }

  function departurePlanError(p: Aircraft, actions: SurfaceAction[]) {
    const crossings = departureCrossings(p);
    for (const [index, step] of actions.entries()) {
      if (step.action === 'cross') {
        if (step.runway !== crossings[index])
          return `Unable, no modeled crossing from our position to runway ${step.runway}.`;
      } else if (step.action === 'hold') {
        const target = crossings[index] ?? p.rwy;
        if (step.runway !== target)
          return `Unable, no modeled hold point from our position for runway ${step.runway}.`;
        if (index !== actions.length - 1)
          return 'Unable, the hold-short limit must be resolved before continuing.';
      } else return 'Unable, instruction not supported.';
    }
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
    if (p.manualGround) {
      const crossing = actions.findIndex(({ action }) => action === 'cross');
      if (
        crossing >= 0 &&
        actions
          .slice(crossing + 1)
          .some(({ action }) => action !== 'handoffGround')
      )
        return 'Transfer to Ground after crossing the runway.';
    }
    if (!p.arrival) {
      if (
        p.manualGround &&
        actions.at(-1)?.action === 'handoffGround' &&
        (actions.length === 1 ||
          (actions.length === 2 && first.action === 'cross'))
      )
        return;
      return departurePlanError(p, actions);
    }
    return arrivalPlanError(p, actions);
  }

  function arrivalPlanError(p: Aircraft, actions: SurfaceAction[]) {
    let plannedCrossings =
      usedExit(p)?.crossings.slice(p.arrivalCrossingIndex ?? 0) ?? [];
    let crossingLink = crossingTarget(p);
    let node = arrivalNode(p, crossingLink);
    for (const [index, a] of actions.entries()) {
      if (index > 0 && p.controller === 'ground' && a.action !== 'hold')
        return 'Wait for a runway crossing request from Ground.';
      if (a.action === 'exit') {
        if (node !== 'rollout')
          return 'Unable to exit from our current position.';
        const crossings = exitCrossings(p, a.exit, actions);
        if (!crossings)
          return 'Say again with a taxiway for the crossing or hold instruction.';
        plannedCrossings = crossings;
        crossingLink = plannedCrossings[0]?.runway;
        node = crossingLink ? 'nearCrossing' : 'clear';
      } else if (a.action === 'cross') {
        if (a.runway !== crossingLink)
          return (
            'Unable, no modeled crossing from our position to runway ' +
            a.runway +
            '.'
          );
        if (p.manualGround && !activeRunway(a.runway))
          return 'Ground handles crossings of inactive runways.';
        plannedCrossings = plannedCrossings.slice(1);
        crossingLink = plannedCrossings[0]?.runway;
        node = crossingLink ? 'nearCrossing' : 'clear';
      } else if (a.action === 'hold') {
        if (a.runway !== crossingLink)
          return (
            'Unable, no modeled hold point from our position for runway ' +
            a.runway +
            '.'
          );
        if (index !== actions.length - 1)
          return 'Unable, the hold-short limit must be resolved before continuing.';
      } else if (a.action === 'handoffGround') {
        if (!['nearCrossing', 'clear'].includes(node))
          return 'Wait until the arrival is clear of the runway.';
        node = 'ground';
        crossingLink = undefined;
      }
    }
  }

  function arrivalNode(p: Aircraft, runway?: string) {
    if (p.phase === 'rolling') return 'rollout';
    if (!['vacated', 'holdingCross'].includes(p.phase)) return 'unavailable';
    return runway ? 'nearCrossing' : 'clear';
  }

  function exitCrossings(p: Aircraft, exit: string, actions: SurfaceAction[]) {
    if (exit && exit !== 'when able') return namedExit(p, exit)?.crossings;
    const options = feasibleExits(p.rwy, p.motion);
    const plannedCrossings = options[0]?.crossings ?? [];
    const routeKey = (crossings: typeof plannedCrossings) =>
      crossings.map(({ runway }) => runway).join('/');
    if (
      actions.some(({ action }) => action === 'cross' || action === 'hold') &&
      options.some(
        ({ crossings }) => routeKey(crossings) !== routeKey(plannedCrossings),
      )
    )
      return;
    return plannedCrossings;
  }

  function advanceCrossAndHold(
    s: Shift,
    p: Aircraft,
    runway: string,
    holdRunway: string,
    quiet: boolean,
  ): CommandResult {
    const result = applyCommand(s, p.id, 'cross', runway, { quiet: true });
    if (result.error) return result;
    const m = quiet
      ? null
      : radioCue(s, p, 'crossHold', 'clearance', undefined, runway, holdRunway);
    if (quiet || m) {
      p.acknowledgedHold = holdRunway;
      explicitHold(p, holdRunway);
    }
    return { text: m?.text || result.text };
  }

  function advanceDepartureSequence(
    s: Shift,
    p: Aircraft,
    runway: string,
    remaining: SurfaceAction[],
    quiet: boolean,
  ): CommandResult {
    const result = applyCommand(s, p.id, 'cross', runway, { quiet: true });
    if (result.error) return result;
    p.surfacePlan = remaining;
    p.surfacePlanAcknowledged = true;
    if (quiet) return result;
    const last = remaining.at(-1);
    const m = radioCue(
      s,
      p,
      'crossSequence',
      'clearance',
      undefined,
      p.rwy,
      last?.action === 'hold' ? last.runway : undefined,
      [
        runway,
        ...remaining.flatMap(({ action, runway }) =>
          action === 'cross' ? [runway] : [],
        ),
      ],
    );
    return { text: m?.text || result.text };
  }

  function advanceSurfacePlan(
    s: Shift,
    p: Aircraft,
    actions: SurfaceAction[],
    quiet = false,
  ): CommandResult {
    const [step, ...remaining] = actions;
    if (!step) return { text: 'Clearance complete.' };
    if (
      !p.arrival &&
      step.action === 'cross' &&
      remaining[0]?.action === 'cross'
    )
      return advanceDepartureSequence(s, p, step.runway, remaining, quiet);
    const next =
      step.action === 'cross' && remaining.length === 1 ? remaining[0] : null;
    if (step.action === 'cross' && next?.action === 'hold')
      return advanceCrossAndHold(s, p, step.runway, next.runway, quiet);
    const crossGround = next?.action === 'handoffGround';
    const r = applyCommand(s, p.id, step.action, step.exit ?? step.runway, {
      quiet: quiet || crossGround,
    });
    if (r.error) return r;
    if (step.action === 'cross' || step.action === 'exit') {
      if (remaining.length) p.surfacePlan = remaining;
      else delete p.surfacePlan;
      if (crossGround) {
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
  function resumeSurfacePlan(s: Shift, p: Aircraft) {
    const plan = p.surfacePlan,
      quiet = p.surfacePlanAcknowledged;
    delete p.surfacePlan;
    delete p.surfacePlanAcknowledged;
    if (!plan?.length) return;
    const result = advanceSurfacePlan(s, p, plan, quiet);
    if (result.error) info(s, result.error, p.id, 'advisory');
  }

  return {
    departureCrossings,
    surfacePlanError,
    advanceSurfacePlan,
    resumeSurfacePlan,
  };
}
