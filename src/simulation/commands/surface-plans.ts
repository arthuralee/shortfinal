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
) {
  const { feasibleExits, namedExit, usedExit } = exits;
  const { info, radioCue } = events;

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
  function advanceSurfacePlan(
    s: Shift,
    p: Aircraft,
    actions: SurfaceAction[],
    quiet = false,
  ): CommandResult {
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
      if (m) {
        p.acknowledgedHold = holdRunway;
        explicitHold(p, holdRunway);
      }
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
  function resumeSurfacePlan(s: Shift, p: Aircraft) {
    const plan = p.surfacePlan,
      quiet = p.surfacePlanAcknowledged;
    delete p.surfacePlan;
    delete p.surfacePlanAcknowledged;
    if (!plan?.length) return;
    const result = advanceSurfacePlan(s, p, plan, quiet);
    if (result.error) info(s, result.error, p.id, 'advisory');
  }

  return { surfacePlanError, advanceSurfacePlan, resumeSurfacePlan };
}
