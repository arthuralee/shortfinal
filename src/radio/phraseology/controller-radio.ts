import {
  canReturnGround,
  departureCrossingRoutes,
  isArrivalCrossing,
  isDepartureCrossing,
} from '../../scenarios/crossings.ts';
import type { RadioMission as Mission } from '../../scenarios/radio.ts';
import type { Airport } from '../../airports/types.ts';
import type { SurfaceAction } from '../../simulation/types.ts';
import { spokenRunway as controllerRunway } from './runways.ts';
import { isSurfaceAction } from '../../simulation/commands/intents.ts';
import { groundControllerInstruction } from './ground-radio.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';

export function towerInstruction(
  p: { rwy?: string; holdShortRunway?: string; nextCrossingRunway?: string },
  a: string,
  airport: Pick<Airport, 'departure'>,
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
    : departureCrossingRoutes(mission, id);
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
    } else if (
      action === 'handoffGround' &&
      last &&
      (arrival || canReturnGround(mission, id))
    ) {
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
  station: 'tower' | 'ground';
  destination?: string;
  scenario: string;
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
        ![
          'station',
          'scenario',
          'id',
          'action',
          'actions',
          'rwy',
          'destination',
        ].includes(k),
    )
  )
    return null;
  const cue = payload as ControllerCue;
  if (
    (cue.station !== 'tower' && cue.station !== 'ground') ||
    typeof cue.id !== 'string' ||
    typeof cue.scenario !== 'string' ||
    [cue.action, cue.rwy, cue.destination].some(
      (value) => value !== undefined && typeof value !== 'string',
    )
  )
    return null;
  return cue;
}

function towerCueInstruction(payload: ControllerCue, mission: Mission) {
  const { id, action, actions, rwy } = payload;
  const assigned = mission.assignments.get(id);
  if (!assigned || !rwy) return;
  if (actions !== undefined) {
    if (assigned === rwy && action === undefined)
      return surfaceInstruction(mission, id, actions);
    return;
  }
  if (typeof action !== 'string' || !towerActions.includes(action)) return;
  const arrival = !!mission.fleet[id].arrival;
  const surface = action === 'cross' || action === 'hold';
  const crossing =
    surface &&
    (arrival
      ? isArrivalCrossing(mission, assigned, rwy)
      : isDepartureCrossing(mission, id, rwy));
  if (!crossing && assigned !== rwy) return;
  if (arrival && (surface ? !crossing : ['lineup', 'takeoff'].includes(action)))
    return;
  const departureActions = ['lineup', 'takeoff', 'hold', 'handoff'];
  if (canReturnGround(mission, id)) departureActions.push('handoffGround');
  if (!arrival && !crossing && !departureActions.includes(action)) return;
  return towerInstruction(
    { rwy: assigned, holdShortRunway: crossing ? rwy : undefined },
    action,
    mission.airport,
  );
}

export function controllerMessage(payload: ControllerCue, mission: Mission) {
  const { id, station, actions, destination } = payload;
  const callsign = mission.fleet[id]?.callsign ?? id;
  if (station === 'ground') {
    if (actions !== undefined) return null;
    const instruction = groundControllerInstruction(payload, mission);
    return instruction
      ? controllerDelivery(
          id,
          callsign,
          instruction.line,
          station,
          instruction.destination,
        )
      : null;
  }
  if (destination !== undefined) return null;
  const line = towerCueInstruction(payload, mission);
  return line ? controllerDelivery(id, callsign, line) : null;
}

export function controllerDelivery(
  id: string,
  callsign: string,
  line: string,
  station: ControllerCue['station'] = 'tower',
  taxiRoute?: string,
) {
  return {
    station,
    id,
    text: sayCall(callsign) + ', ' + line + '.',
    readbackContext: { callsign, ...(taxiRoute ? { taxiRoute } : {}) },
    direction:
      'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.',
  };
}
