import {
  aircraftSnapshot,
  type AircraftSnapshot,
} from '../movement/snapshot.ts';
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
import { crossingTarget } from './normalize-intent.ts';

export { crossingTarget };

export function createSurfacePlans(
  exits: Pick<
    ReturnType<typeof createRunwayExits>,
    'feasibleExits' | 'namedExit' | 'usedExit' | 'crossingBlocked'
  >,
  groundDepartures: ReturnType<typeof createTraffic>['groundDepartures'],
  events: Pick<
    ReturnType<typeof createTowerEvents>,
    'info' | 'surfaceReadback' | 'radioCue'
  >,
  commandError: (
    aircraft: Aircraft,
    action: string,
    destination?: string,
  ) => string | undefined,
  startCrossing: (p: Aircraft) => void,
  transferGround: (
    s: Shift,
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) => void,
  activeRunway: (runway: string) => boolean,
) {
  const { feasibleExits, namedExit, usedExit } = exits;
  const { info, surfaceReadback, radioCue } = events;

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

  // Only the unexecuted tail belongs to the aircraft. Consuming it never
  // acknowledges the original clearance again.
  function advanceSurfacePlan(
    s: Shift,
    p: Aircraft,
    actions: SurfaceAction[],
    planes?: readonly AircraftSnapshot[],
  ) {
    const [step, ...remaining] = actions;
    delete p.surfacePlan;
    switch (step.action) {
      case 'exit':
        if (step.expedite) p.expediteVacating = true;
        else delete p.expediteVacating;
        if (step.exit === 'when able') delete p.requestedExit;
        else p.requestedExit = step.exit;
        break;
      case 'cross':
        startCrossing(p);
        if (step.expedite) p.expediteCrossing = true;
        if (remaining[0]?.action === 'hold') {
          p.acknowledgedHold = remaining[0].runway;
          explicitHold(p, remaining[0].runway);
          return;
        }
        break;
      case 'hold':
        explicitHold(p, step.runway);
        if (p.phase === 'vacated') p.acknowledgedHold = step.runway;
        return;
      case 'handoffGround':
        transferGround(
          s,
          p,
          planes ?? Object.values(s.planes).map(aircraftSnapshot),
        );
        return;
    }
    if (remaining.length) p.surfacePlan = structuredClone(remaining);
  }

  const blockedExit =
    'Unable, opposing taxi traffic is blocking the crossing exit.';

  const onNamedExit = (p: Aircraft, first: SurfaceAction) =>
    first.action === 'exit' &&
    p.arrival &&
    p.controller === 'tower' &&
    usedExit(p)?.name === first.exit;

  // The turn can start during transcription or readback. Only the exact
  // exit already in use can satisfy the first step of a compound clearance.
  function startedCompoundExit(p: Aircraft, actions: SurfaceAction[]) {
    return (
      actions.length > 1 &&
      onNamedExit(p, actions[0]) &&
      !p.arrivalCrossingIndex &&
      ['exiting', 'vacated', 'holdingCross'].includes(p.phase)
    );
  }

  function confirmingCurrentExit(p: Aircraft, actions: SurfaceAction[]) {
    const [step] = actions;
    return (
      actions.length === 1 &&
      step.action === 'exit' &&
      p.phase === 'exiting' &&
      p.arrival &&
      p.controller === 'tower' &&
      ((step.exit === 'when able' && step.expedite) || onNamedExit(p, step))
    );
  }

  function acceptSurfacePlan(
    s: Shift,
    p: Aircraft,
    actions: SurfaceAction[],
    readBack: boolean,
  ): CommandResult {
    if (
      !Array.isArray(actions) ||
      !actions.length ||
      !Array.from(actions).every(isSurfaceAction)
    )
      return { error: 'Unable in our current position.' };

    const first = actions[0];
    const committed = startedCompoundExit(p, actions);
    if (confirmingCurrentExit(p, actions)) {
      if (first.expedite) p.expediteVacating = true;
      const reply = readBack ? surfaceReadback(s, p, actions) : undefined;
      return { text: reply?.text ?? 'Clearance accepted.' };
    }
    const remaining = committed ? actions.slice(1) : actions;
    const waitForExit = committed && p.phase === 'exiting';
    const error = surfacePlanError(
      waitForExit ? { ...p, phase: 'vacated' } : p,
      remaining,
    );
    if (error) return { error };
    if (
      remaining[0].action === 'cross' &&
      p.arrival &&
      exits.crossingBlocked(p, Object.values(s.planes).map(aircraftSnapshot))
    )
      return { error: blockedExit };
    const readback = readBack
      ? surfaceReadback(s, p, structuredClone(actions))
      : undefined;
    if (waitForExit) {
      if (first.expedite) p.expediteVacating = true;
      p.surfacePlan = structuredClone(remaining);
    } else advanceSurfacePlan(s, p, remaining);
    return { text: readback?.text ?? 'Clearance accepted.' };
  }

  function resumeSurfacePlan(
    s: Shift,
    p: Aircraft,
    planes: readonly AircraftSnapshot[],
  ) {
    const plan = p.surfacePlan;
    if (!plan?.length) return;
    const [step] = plan;
    const error =
      commandError(p, step.action, step.exit ?? step.runway) ??
      (step.action === 'cross' && exits.crossingBlocked(p, planes)
        ? blockedExit
        : undefined);
    if (error) {
      delete p.surfacePlan;
      info(s, error, p.id, 'advisory');
      radioCue(s, p, 'unablePlan', 'reply', 'plan-blocked');
      return;
    }
    advanceSurfacePlan(s, p, plan, planes);
  }

  return {
    departureCrossings,
    surfacePlanError,
    acceptSurfacePlan,
    resumeSurfacePlan,
  };
}
