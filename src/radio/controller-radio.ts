import { missions } from '../game/missions.ts';
import { isDepartureCrossing } from '../game/scenario.ts';
import type { Airport } from '../airports/types.ts';
import { spokenRunway as controllerRunway } from '../game/runways.ts';
import { sayCall } from './radio-performance.ts';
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
  const target = p.holdShortRunway ?? airport.directions[p.rwy].cross;
  return {
    land: 'runway ' + controllerRunway(p.rwy) + ', cleared to land',
    continue: 'continue approach, runway ' + controllerRunway(p.rwy),
    around: 'go around',
    lineup: 'runway ' + controllerRunway(p.rwy) + ', line up and wait',
    takeoff: 'runway ' + controllerRunway(p.rwy) + ', cleared for takeoff',
    hold:
      'hold short of runway ' + controllerRunway(p.holdShortRunway ?? p.rwy),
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
          'rwy',
          'lead',
          'taxiTo',
        ].includes(k),
    )
  )
    return null;
  const { station, id, action, rwy, lead, taxiTo } = payload;
  if (station !== 'tower' || typeof action !== 'string') return null;
  const mission = radioMission(id, payload.scenario, registry);
  if (!mission && !legacyRadio(id, payload.scenario)) return null;
  let line;
  if (mission) {
    const arrival = !!mission.fleet[id].arrival;
    const assigned = mission.assignments.get(id);
    const departureCrossing =
      !arrival &&
      ['cross', 'hold'].includes(action) &&
      isDepartureCrossing(mission, id, rwy);
    if (
      (!departureCrossing && assigned !== rwy) ||
      !towerActions.includes(action) ||
      lead !== undefined ||
      taxiTo !== undefined
    )
      return null;
    if (
      arrival
        ? ['lineup', 'takeoff'].includes(action)
        : !departureCrossing &&
          !['lineup', 'takeoff', 'hold', 'handoff'].includes(action)
    )
      return null;
    if (
      arrival &&
      ['cross', 'hold'].includes(action) &&
      !mission.airport.directions[rwy].cross
    )
      return null;
    line = towerInstruction(
      { rwy: assigned, holdShortRunway: departureCrossing ? rwy : undefined },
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
  return {
    station,
    id,
    text: sayCall(mission?.fleet[id]?.callsign ?? id) + ', ' + line + '.',
    direction:
      'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.',
  };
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
            ? (p.holdShortRunway ?? p.rwy)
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
