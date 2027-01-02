import {
  canReturnGround,
  isArrivalCrossing,
  isDepartureCrossing,
} from '../../scenarios/crossings.ts';
import type { RadioMission as Mission } from '../../scenarios/radio.ts';
import type { Airport } from '../../airports/types.ts';
import type { SurfaceAction } from '../../simulation/types.ts';
import { spokenRunway as controllerRunway } from './runways.ts';
import { surfaceInstruction } from './surface-radio.ts';
import { mayReportIntersection } from './intersection-traffic.ts';
import {
  groundControllerInstruction,
  groundReadbackContext,
  groundReadbackKey,
} from './ground-radio.ts';
import { sayCall } from './radio-performance.ts';
import {
  authorizedDepartureEntry,
  departureEntryQualifier,
} from './departure-entry.ts';

export function towerInstruction(
  p: { rwy?: string; holdShortRunway?: string; nextCrossingRunway?: string },
  a: string,
  airport: Pick<Airport, 'departure'>,
  departureEntry?: string,
) {
  if (!p.rwy) return;
  const target = p.holdShortRunway ?? p.nextCrossingRunway;
  const departure =
    'runway ' +
    controllerRunway(p.rwy) +
    departureEntryQualifier(departureEntry);
  const lines: Record<string, string | undefined> = {
    land: 'runway ' + controllerRunway(p.rwy) + ', cleared to land',
    continue: 'continue approach, runway ' + controllerRunway(p.rwy),
    around: 'go around',
    lineup: departure + ', line up and wait',
    takeoff: departure + ', cleared for takeoff',
    cancelTakeoff:
      'runway ' + controllerRunway(p.rwy) + ', cancel takeoff clearance',
    disregard: 'disregard last transmission',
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
  'cancelTakeoff',
  'disregard',
  'hold',
  'cross',
  'handoff',
  'handoffGround',
];
export interface ControllerCue {
  holdRunway?: string;
  trafficId?: string;
  yieldAt?: string;
  station: 'tower' | 'ground';
  destination?: string;
  departureEntry?: string;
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
          'holdRunway',
          'trafficId',
          'yieldAt',
          'departureEntry',
        ].includes(k),
    )
  )
    return null;
  const cue = payload as ControllerCue;
  if (
    (cue.station !== 'tower' && cue.station !== 'ground') ||
    typeof cue.id !== 'string' ||
    typeof cue.scenario !== 'string' ||
    [
      cue.action,
      cue.rwy,
      cue.destination,
      cue.holdRunway,
      cue.departureEntry,
      cue.trafficId,
      cue.yieldAt,
    ].some((value) => value !== undefined && typeof value !== 'string')
  )
    return null;
  return cue;
}

function towerCueInstruction(payload: ControllerCue, mission: Mission) {
  const { id, action, actions, rwy, departureEntry } = payload;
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
  if (
    arrival &&
    (surface
      ? !crossing
      : ['lineup', 'takeoff', 'cancelTakeoff'].includes(action))
  )
    return;
  const departureActions = [
    'lineup',
    'takeoff',
    'cancelTakeoff',
    'disregard',
    'hold',
    'handoff',
  ];
  if (canReturnGround(mission, id)) departureActions.push('handoffGround');
  if (!arrival && !crossing && !departureActions.includes(action)) return;
  return towerInstruction(
    { rwy: assigned, holdShortRunway: crossing ? rwy : undefined },
    action,
    mission.airport,
    departureEntry,
  );
}

export function controllerMessage(payload: ControllerCue, mission: Mission) {
  const { id, station, action, actions, rwy, destination, departureEntry } =
    payload;
  const callsign = mission.fleet[id]?.callsign ?? id;
  if (station === 'ground') {
    if (actions !== undefined || departureEntry !== undefined) return null;
    const instruction = groundControllerInstruction(payload, mission);
    return instruction
      ? controllerDelivery(
          id,
          callsign,
          instruction.line,
          station,
          groundReadbackContext(
            groundReadbackKey(action!),
            instruction.destination,
            mission,
            payload.trafficId,
          ),
        )
      : null;
  }
  if (
    destination !== undefined ||
    payload.holdRunway !== undefined ||
    payload.yieldAt !== undefined ||
    (payload.trafficId !== undefined &&
      (action !== 'land' ||
        !mayReportIntersection(mission, id, payload.trafficId))) ||
    (departureEntry !== undefined &&
      ((action !== 'lineup' && action !== 'takeoff') ||
        !authorizedDepartureEntry(mission, id, rwy, departureEntry)))
  )
    return null;
  const line = towerCueInstruction(payload, mission);
  return line
    ? controllerDelivery(
        id,
        callsign,
        payload.trafficId
          ? 'traffic holding on the intersecting runway, ' + line
          : line,
        station,
        departureEntry ? { departureEntry } : undefined,
      )
    : null;
}

export function controllerDelivery(
  id: string,
  callsign: string,
  line: string,
  station: ControllerCue['station'] = 'tower',
  context: {
    taxiRoute?: string;
    departureEntry?: string;
    taxiway?: string;
    trafficCallsign?: string;
  } = {},
) {
  return {
    station,
    id,
    text: sayCall(callsign) + ', ' + line + '.',
    readbackContext: { callsign, ...context },
    direction:
      'Clear, clipped controller cadence. Keep the callsign attached to the clearance. Separate the clauses lightly without inserting dead air.',
  };
}
