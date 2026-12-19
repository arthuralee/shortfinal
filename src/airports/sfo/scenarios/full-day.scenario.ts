import { sfo, sfoBounds } from '../airport.ts';
import { createAirportGeometry } from '../../geometry.ts';
import {
  GATE_WAIT,
  PUSHBACK_SPEED,
  TAXI_SPEED,
} from '../../../game/aircraft-dynamics.ts';
import { airframeFor, equipment } from '../../../game/fleet.ts';
import {
  buildScheduleWindow,
  type RecordedSchedule,
} from '../../../game/scenario.ts';
import { recordedAppearance } from './recorded-appearance.ts';
import day from './sfo-day.json' with { type: 'json' };

const CHECK_IN = 6.5 * 1852;
const APPROACH_SPEED = 64;
// Allow time for the modeled rollout, exit, and the following short-final check.
const ARRIVAL_SPACING = 60;
const lastArrival = new Map<string, number>();
const { groundDeparture } = createAirportGeometry(sfo);
// Use separate exits so pushback and taxi streams do not block each other.
const departureStands: Record<string, string> = {
  '01L': 'jetblue-stand',
  '01R': 'united-stand',
  '28L': 'united-stand',
  '28R': 'jetblue-stand',
};
const DEPARTURE_BUFFER = 60;
const departureLeadTimes = new Map(
  Object.entries(departureStands).map(([runway, stand]) => {
    const route = groundDeparture(stand, runway);
    const travelTime =
      route.pushbackLength / PUSHBACK_SPEED + route.length / TAXI_SPEED;
    return [runway, GATE_WAIT + Math.ceil(travelTime) + DEPARTURE_BUFFER];
  }),
);
const equipmentByType = new Map(
  Object.entries(equipment).map(([id, model]) => [model.type, id]),
);
// Keep the observed type on the strip. Use an unpainted stand-in when a mesh is unavailable.
const standIn: Record<string, string> = {
  A21N: 'A321',
  A332: 'A333',
  A35K: 'A359',
  B744: 'B748',
  B762: 'B763',
  B77W: 'B772',
  B78X: 'B789',
  BCS3: 'A319',
  CRJ9: 'CRJ2',
  E295: 'E75L',
};

const schedule: RecordedSchedule = {
  timeZoneLabel: 'PDT',
  presets: [
    { label: 'Easy', start: 6 * 60 + 30, minutes: 30 },
    { label: 'Medium', start: 13 * 60 + 30, minutes: 30 },
    { label: 'Hard', start: 10 * 60 + 30, minutes: 30 },
  ],
  flights: day.operations.map((op) => {
    const {
      arrival,
      carrier,
      flight,
      operation,
      remote,
      runway,
      second,
      type,
    } = op;
    const modelType = standIn[type] ?? type;
    const model = equipmentByType.get(modelType);
    if (!model) throw new Error('Missing aircraft model for ' + type);
    let simulatedTime = second;
    if (arrival) {
      simulatedTime = Math.max(
        second,
        (lastArrival.get(runway) ?? -Infinity) + ARRIVAL_SPACING,
      );
      lastArrival.set(runway, simulatedTime);
    }
    const stand = departureStands[runway];
    return {
      id: 'SFO-' + operation,
      callsign: carrier + ' ' + flight.slice(carrier.length),
      flight,
      operation,
      second,
      arrival,
      rwy: runway,
      due:
        simulatedTime -
        (arrival ? CHECK_IN / APPROACH_SPEED : departureLeadTimes.get(runway)),
      ...(!arrival ? { departureStand: stand } : {}),
      type,
      airframe: airframeFor(modelType),
      appearance: recordedAppearance(flight, carrier, type) ?? {
        equipment: model,
      },
      from: arrival ? remote : sfo.code,
      to: arrival ? sfo.code : remote,
      scheduledLocal: new Date(second * 1000).toISOString().slice(11, 16),
      scheduledOrder: second,
      color: '#76a5f7',
    };
  }),
};

const initial = schedule.presets[1];
export default buildScheduleWindow(
  {
    id: 'sfoSchedule',
    default: true,
    airport: sfo,
    title: 'SFO · Full Day',
    brief: '',
    guide:
      'Presets open at the first check-in. Custom shifts open four minutes before the selected window. Shifts stay open four minutes after it. Arrivals check in at 6.5 NM and are spaced for the simulated rollout. Departures push back from simulated gates and request clearance at each runway crossing and before takeoff.',
    intro: 'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s.',
    active: ['01L', '01R', '28L', '28R'],
    date: day.date,
    scheduleNote:
      'Strip times show the recorded local times from September 30, 2026. Simulated arrivals on the same runway are spaced at least 60 seconds apart.',
    boardDate: 'SEP 30 · PDT',
    fullDuration: true,
    rollingBoard: true,
    approach: APPROACH_SPEED,
    checkIn: CHECK_IN,
    bounds: { ...sfoBounds, xMax: 12700, zMax: 6900 },
    recordedSchedule: schedule,
  },
  initial.start,
  initial.minutes,
);
