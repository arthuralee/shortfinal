import { missions } from '../game/missions.ts';
import {
  isArrivalCrossing,
  isDepartureCrossing,
  type Mission,
} from '../game/scenario.ts';
import type { Airport } from '../airports/types.ts';
import type { Aircraft, CommandIntent, SurfaceAction } from '../game/types.ts';
import { spokenRunway as controllerRunway } from '../game/runways.ts';
import { isSurfaceAction } from '../game/surface-clearance.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';
import { legacyRadio, radioMission } from './pilot-radio.ts';

// Speak the existing, fixed game clearance text; never synthesize caller-supplied text.
export const instruction = {
  land: 'wind two six zero at eight, runway two seven, cleared to land',
  continue: 'continue approach, runway two seven',
  takeoff: 'wind two six zero at eight, runway two seven, cleared for takeoff',
  lineup: 'runway two seven, line up and wait',
  around: 'go around',
  cross: 'cross runway two seven at Charlie',
  hold: 'hold short of runway two seven',
  holdpos: 'hold position',
  resume: 'resume taxi',
  exitBravo: 'exit at Bravo',
  exitDelta: 'exit at Delta',
  taxi: 'taxi',
  push: 'pushback approved',
  handoff: 'contact departure one two four point seven',
  handoffGround: 'contact ground one two one point seven',
  northTaxi:
    'taxi to North Parking via Alpha, cross runway two seven at Charlie',
};
export function towerInstruction(p, a, airport: Airport) {
  const target = p.holdShortRunway ?? p.nextCrossingRunway;
  return {
    land: 'runway ' + controllerRunway(p.rwy) + ', cleared to land',
    continue: 'continue approach, runway ' + controllerRunway(p.rwy),
    around: 'go around',
    lineup: 'runway ' + controllerRunway(p.rwy) + ', line up and wait',
    takeoff: 'runway ' + controllerRunway(p.rwy) + ', cleared for takeoff',
    hold: 'hold short of runway ' + controllerRunway(target ?? p.rwy),
    cross: target ? 'cross runway ' + controllerRunway(target) : undefined,
    handoff: 'contact ' + airport.departure,
    handoffGround: 'contact ground',
  }[a];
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
  const arrival = mission.fleet[id].arrival;
  const clauses: string[] = [];
  const runways: string[] = [];
  let routes = arrival
    ? mission.arrivalCrossings.get(assigned)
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

export function controllerCue(payload, registry = missions) {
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
          'lead',
          'taxiTo',
        ].includes(k),
    )
  )
    return null;
  const { station, id, action, actions, rwy, lead, taxiTo } = payload;
  if (station !== 'tower') return null;
  const mission = radioMission(id, payload.scenario, registry);
  if (!mission && !legacyRadio(id, payload.scenario)) return null;
  let line;
  if (actions !== undefined) {
    if (
      !mission ||
      mission.assignments.get(id) !== rwy ||
      action !== undefined ||
      lead !== undefined ||
      taxiTo !== undefined
    )
      return null;
    line = surfaceInstruction(mission, id, actions);
    if (!line) return null;
  } else if (typeof action !== 'string') return null;
  else if (mission) {
    const arrival = !!mission.fleet[id].arrival;
    const assigned = mission.assignments.get(id);
    const surface = action === 'cross' || action === 'hold';
    const crossing =
      surface &&
      (arrival
        ? isArrivalCrossing(mission, assigned, rwy)
        : isDepartureCrossing(mission, id, rwy));
    if (
      (!crossing && assigned !== rwy) ||
      !towerActions.includes(action) ||
      lead !== undefined ||
      taxiTo !== undefined
    )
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
  } else {
    if (rwy !== undefined || (action !== 'taxi' && taxiTo !== undefined))
      return null;
    if (action === 'follow' || action === 'followLand') {
      if (
        !['JETBLUE 217', 'AMERICAN 305'].includes(id) ||
        !['JETBLUE 217', 'AMERICAN 305'].includes(lead) ||
        lead === id
      )
        return null;
      line =
        'follow ' +
        sayCall(lead) +
        (action === 'followLand' ? ', runway two seven, cleared to land' : '');
    } else {
      if (lead !== undefined || !Object.hasOwn(instruction, action))
        return null;
      line = instruction[action];
      if (action === 'taxi') {
        if (taxiTo === 'park') line = 'taxi to parking via Alpha';
        else if (taxiTo === 'hold')
          line =
            'taxi to runway two seven via Alpha, hold short of runway two seven';
        else return null;
      }
    }
  }
  const callsign = mission?.fleet[id]?.callsign ?? id;
  return {
    station,
    id,
    text: sayCall(callsign) + ', ' + line + '.',
    readbackContext: { callsign, ...(lead === undefined ? {} : { lead }) },
    direction:
      'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.',
  };
}

export function controllerIntentTransmission(
  p: Aircraft,
  intent: CommandIntent,
  scenario: string,
) {
  if ('action' in intent)
    return controllerTransmission(
      p,
      intent.action,
      intent.destination,
      scenario,
    );
  const cue = {
    station: 'tower',
    scenario,
    id: p.id,
    rwy: p.rwy,
    actions: intent.actions,
  };
  const line = controllerCue(cue);
  return line ? { cue, text: line.text } : null;
}
export function controllerTransmission(p, action, lead, scenario?: string) {
  const scoped = radioMission(p.id, scenario);
  const cue = {
    station: 'tower',
    ...(scenario ? { scenario } : {}),
    id: p.id,
    action,
    ...(scoped
      ? {
          rwy: ['cross', 'hold'].includes(action)
            ? (p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy)
            : p.rwy,
        }
      : {}),
    ...(lead !== undefined ? { lead } : {}),
    ...(action === 'taxi'
      ? {
          taxiTo:
            p.phase === 'vacated' ||
            p.previous === 'vacated' ||
            p.goal === 'park'
              ? 'park'
              : 'hold',
        }
      : {}),
  };
  const line = controllerCue(cue);
  return line ? { cue, text: line.text } : null;
}
