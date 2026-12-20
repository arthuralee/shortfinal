import {
  isArrivalCrossing,
  isDepartureCrossing,
} from '../../scenarios/crossings.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type { Airport } from '../../airports/types.ts';
import type { SurfaceAction } from '../../simulation/types.ts';
import { spokenRunway as controllerRunway } from './runways.ts';
import { isSurfaceAction } from '../../simulation/commands/intents.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';

export function towerInstruction(
  p: { rwy?: string; holdShortRunway?: string; nextCrossingRunway?: string },
  a: string,
  airport: Airport,
) {
  if (!p.rwy) return;
  const target = p.holdShortRunway ?? p.nextCrossingRunway;
  const lines: Record<string, string | undefined> = {
    land: 'runway ' + controllerRunway(p.rwy) + ', cleared to land',
    continue: 'continue approach, runway ' + controllerRunway(p.rwy),
    around: 'go around',
    lineup: 'runway ' + controllerRunway(p.rwy) + ', line up and wait',
    takeoff: 'runway ' + controllerRunway(p.rwy) + ', cleared for takeoff',
    hold: 'hold short of runway ' + controllerRunway(target ?? p.rwy),
    cross: target ? 'cross runway ' + controllerRunway(target) : undefined,
    handoff: 'contact ' + airport.departure,
    handoffGround: 'contact ground',
  };
  return lines[a];
}

const towerActions = [
  'land',
  'continue',
  'around',
  'lineup',
  'takeoff',
  'hold',
  'cross',
  'handoff',
  'handoffGround',
];
function surfaceInstruction(
  mission: Mission,
  id: string,
  actions: SurfaceAction[],
) {
  if (
    !Array.isArray(actions) ||
    !actions.length ||
    !actions.every(isSurfaceAction)
  )
    return;
  const assigned = mission.assignments.get(id);
  if (!assigned) return;
  const arrival = mission.fleet[id].arrival;
  const clauses: string[] = [];
  const runways: string[] = [];
  let routes = arrival
    ? (mission.arrivalCrossings.get(assigned) ?? [])
    : [
        mission.groundRoutes.get(id)?.crossings.map(({ runway }) => runway) ??
          [],
      ];
  let requiresFirstCrossing = false;
  for (const [index, step] of actions.entries()) {
    const { action, runway, exit } = step;
    const last = index === actions.length - 1;
    if (action === 'exit' && arrival && index === 0) {
      requiresFirstCrossing = true;
      if (exit === 'when able') clauses.push('exit when able');
      else {
        const exits = mission.airport.directions[assigned].routes?.exits ?? {};
        if (!/^[A-Z]+\d*$/.test(exit) || !Object.hasOwn(exits, exit)) return;
        routes = [exits[exit].crossings?.map(({ runway }) => runway) ?? []];
        clauses.push('exit at ' + spokenTaxiway(exit));
      }
    } else if (action === 'cross' || (action === 'hold' && last)) {
      if (!Object.hasOwn(mission.airport.directions, runway)) return;
      if (!arrival && action === 'hold')
        routes = routes.map((route) => [...route, assigned]);
      runways.push(runway);
      clauses.push(
        (action === 'cross' ? 'cross runway ' : 'hold short of runway ') +
          controllerRunway(runway),
      );
    } else if (action === 'handoffGround' && arrival && last) {
      clauses.push('contact ground');
    } else return;
  }
  if (
    runways.length &&
    !routes.some((route) =>
      route.some(
        (_, offset) =>
          (!requiresFirstCrossing || offset === 0) &&
          runways.every((runway, i) => runway === route[offset + i]),
      ),
    )
  )
    return;
  return clauses.join(', ');
}

export interface ControllerCue {
  station: 'tower';
  scenario?: string;
  id: string;
  action?: string;
  actions?: SurfaceAction[];
  rwy?: string;
}

export function controllerCuePayload(payload: unknown): ControllerCue | null {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).some(
      (k) =>
        !['station', 'scenario', 'id', 'action', 'actions', 'rwy'].includes(k),
    )
  )
    return null;
  const cue = payload as ControllerCue;
  if (
    cue.station !== 'tower' ||
    typeof cue.id !== 'string' ||
    [cue.scenario, cue.action, cue.rwy].some(
      (value) => value !== undefined && typeof value !== 'string',
    )
  )
    return null;
  return cue;
}

export function controllerMessage(payload: ControllerCue, mission: Mission) {
  const { id, action, actions, rwy } = payload;
  const assigned = mission.assignments.get(id);
  if (!assigned || !rwy) return null;
  let line;
  if (actions !== undefined) {
    if (assigned !== rwy || action !== undefined) return null;
    line = surfaceInstruction(mission, id, actions);
    if (!line) return null;
  } else if (typeof action !== 'string') return null;
  else {
    const arrival = !!mission.fleet[id].arrival;
    const surface = action === 'cross' || action === 'hold';
    const crossing =
      surface &&
      (arrival
        ? isArrivalCrossing(mission, assigned, rwy)
        : isDepartureCrossing(mission, id, rwy));
    if ((!crossing && assigned !== rwy) || !towerActions.includes(action))
      return null;
    if (
      arrival
        ? ['lineup', 'takeoff'].includes(action)
        : !crossing &&
          !['lineup', 'takeoff', 'hold', 'handoff'].includes(action)
    )
      return null;
    if (arrival && surface && !crossing) return null;
    line = towerInstruction(
      { rwy: assigned, holdShortRunway: crossing ? rwy : undefined },
      action,
      mission.airport,
    );
  }
  if (!line) return null;
  const callsign = mission.fleet[id]?.callsign ?? id;
  return controllerDelivery(id, callsign, line);
}

export function controllerDelivery(
  id: string,
  callsign: string,
  line: string,
  lead?: string,
) {
  return {
    station: 'tower',
    id,
    text: sayCall(callsign) + ', ' + line + '.',
    readbackContext: { callsign, ...(lead === undefined ? {} : { lead }) },
    direction:
      'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.',
  };
}
