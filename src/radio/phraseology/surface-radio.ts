import {
  canReturnGround,
  departureCrossingRoutes,
} from '../../scenarios/crossings.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import { isSurfaceAction } from '../../simulation/commands/intents.ts';
import type { SurfaceAction } from '../../simulation/types.ts';
import type { PilotMessage } from './pilot-radio.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';
import { spokenRunway } from './runways.ts';

function availableRoutes(
  mission: RadioMission,
  id: string,
  assigned: string,
  first: SurfaceAction,
) {
  const arrival = mission.fleet[id].arrival;
  if (first.action === 'exit') {
    if (!arrival) return;
    if (first.exit !== 'when able') {
      const exits = mission.airport.directions[assigned].routes?.exits ?? {};
      if (!/^[A-Z]+\d*$/.test(first.exit) || !Object.hasOwn(exits, first.exit))
        return;
      return [exits[first.exit].crossings?.map(({ runway }) => runway) ?? []];
    }
  }
  return arrival
    ? (mission.arrivalCrossings.get(assigned) ?? [])
    : departureCrossingRoutes(mission, id);
}

function validRoute(
  mission: RadioMission,
  id: string,
  assigned: string,
  actions: SurfaceAction[],
) {
  const arrival = mission.fleet[id].arrival;
  const first = actions[0];
  let routes = availableRoutes(mission, id, assigned, first);
  if (!routes) return false;
  const runways: string[] = [];
  for (const [index, step] of actions.entries()) {
    const last = index === actions.length - 1;
    if (step.action === 'exit' && index === 0) continue;
    if (step.action === 'handoffGround' && last)
      return (
        (arrival || canReturnGround(mission, id)) &&
        matchesRoute(routes, runways, first)
      );
    if (step.action !== 'cross' && !(step.action === 'hold' && last))
      return false;
    if (!Object.hasOwn(mission.airport.directions, step.runway)) return false;
    if (!arrival && step.action === 'hold')
      routes = routes.map((route) => [...route, assigned]);
    runways.push(step.runway);
  }
  return matchesRoute(routes, runways, first);
}

function matchesRoute(
  routes: readonly (readonly string[])[],
  runways: string[],
  first: SurfaceAction,
) {
  return (
    !runways.length ||
    routes.some((route) =>
      route.some(
        (_, offset) =>
          (first.action !== 'exit' || offset === 0) &&
          runways.every((runway, i) => runway === route[offset + i]),
      ),
    )
  );
}

function surfaceClause(step: SurfaceAction, pilot: boolean) {
  switch (step.action) {
    case 'exit':
      if (step.exit === 'when able')
        return pilot ? 'exiting when able' : 'exit when able';
      return (pilot ? '' : 'exit at ') + spokenTaxiway(step.exit);
    case 'cross':
      return (pilot ? 'cross ' : 'cross runway ') + spokenRunway(step.runway);
    case 'hold':
      return (
        (pilot ? 'hold short ' : 'hold short of runway ') +
        spokenRunway(step.runway)
      );
    case 'handoffGround':
      return pilot ? 'over to ground' : 'contact ground';
  }
}

export function surfaceInstruction(
  mission: RadioMission,
  id: string,
  actions: SurfaceAction[],
  pilot = false,
) {
  const assigned = mission.assignments.get(id);
  if (
    !assigned ||
    !Array.isArray(actions) ||
    !actions.length ||
    !Array.from(actions).every(isSurfaceAction) ||
    !validRoute(mission, id, assigned, actions)
  )
    return;
  return actions
    .map((step) => {
      const clause = surfaceClause(step, pilot);
      if (!step.expedite) return clause;
      const operation =
        step.action === 'cross' ? 'the crossing' : 'vacating the runway';
      return clause + (pilot ? ', expediting ' : ', expedite ') + operation;
    })
    .join(', ');
}

export function surfacePilotMessage(
  mission: RadioMission,
  id: string,
  rwy?: string,
  actions?: SurfaceAction[],
): PilotMessage | null {
  if (!rwy || mission.assignments.get(id) !== rwy || !actions) return null;
  const line = surfaceInstruction(mission, id, actions, true);
  if (
    !line ||
    !(
      actions.some(({ expedite }) => expedite) ||
      (mission.fleet[id].arrival &&
        (actions[0].action === 'exit' || actions[1]?.action === 'cross'))
    )
  )
    return null;
  return {
    kind: 'clearance',
    id,
    radio: 'surface',
    rwy,
    actions,
    text:
      line[0].toUpperCase() +
      line.slice(1) +
      ', ' +
      sayCall(mission.fleet[id].callsign ?? id) +
      '.',
  };
}
