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
import gateData from './sfo-departure-gates.json' with { type: 'json' };
import type { FlightStrip } from '../../../game/types.ts';

const CHECK_IN = 6.5 * 1852;
const APPROACH_SPEED = 64;
// Allow time for the modeled rollout, exit, and the following short-final check.
const ARRIVAL_SPACING = 60;
const lastArrival = new Map<string, number>();
const { groundDeparture } = createAirportGeometry(sfo);
// Unmatched operations retain the original explicitly simulated runway fallback.
const fallbackStands: Record<string, string> = {
  '01L': 'jetblue-stand',
  '01R': 'united-stand',
  '28L': 'united-stand',
  '28R': 'jetblue-stand',
};

type DepartureGate = NonNullable<FlightStrip['departureGate']>;
const historicalGates = new Map<number, DepartureGate>();
if (gateData.date !== day.date || gateData.operationsSha256 !== day.rawSha256)
  throw new Error('Gate assignments do not belong to the recorded SFO day');
for (const row of gateData.departures) {
  const match = row.match;
  if (
    historicalGates.has(row.operation) ||
    (match !== 'flight-number' &&
      match !== 'carrier-time-inferred' &&
      match !== 'unmatched') ||
    (match === 'unmatched'
      ? 'gate' in row
      : !('gate' in row) || !/^[A-G]\d+[A-Z]*$/.test(row.gate))
  )
    throw new Error(
      'Invalid historical departure gate for operation ' + row.operation,
    );
  historicalGates.set(row.operation, {
    match,
    ...('gate' in row ? { gate: row.gate } : {}),
  });
}
const departureOperations = day.operations.filter((op) => !op.arrival);
if (
  historicalGates.size !== departureOperations.length ||
  departureOperations.some((op) => !historicalGates.has(op.operation))
)
  throw new Error(
    'Historical gate manifest does not cover each departure operation',
  );

function departureStand(gate: string | undefined, runway: string) {
  if (!gate) return fallbackStands[runway];
  const concourse = gate[0].toLowerCase();
  const number = Number.parseInt(gate.slice(1), 10);
  // B and F use two representative positions each to distribute the busy streams.
  if (concourse === 'b')
    return number <= 13 ? 'concourse-b-north' : 'concourse-b-south';
  if (concourse === 'f')
    return number <= 10 ? 'concourse-f-short' : 'concourse-f-long';
  return 'concourse-' + concourse;
}

const DEPARTURE_BUFFER = 60;
const departureLeadTimes = new Map<string, number>();
function departureLeadTime(stand: string, runway: string) {
  const key = stand + '/' + runway;
  const cached = departureLeadTimes.get(key);
  if (cached !== undefined) return cached;
  const route = groundDeparture(stand, runway);
  const travelTime =
    route.pushbackLength / PUSHBACK_SPEED + route.length / TAXI_SPEED;
  const lead = GATE_WAIT + Math.ceil(travelTime) + DEPARTURE_BUFFER;
  departureLeadTimes.set(key, lead);
  return lead;
}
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
    const historicalGate = arrival ? undefined : historicalGates.get(operation);
    const stand = arrival
      ? undefined
      : departureStand(historicalGate.gate, runway);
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
        (arrival
          ? CHECK_IN / APPROACH_SPEED
          : departureLeadTime(stand, runway)),
      ...(!arrival
        ? { departureStand: stand, departureGate: historicalGate }
        : {}),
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
    objective:
      'Manage recorded arrivals and departures in a window you choose.',
    guide:
      'Presets open at the first check-in. Custom shifts open four minutes before the selected window. Shifts stay open four minutes after it. Arrivals check in at 6.5 NM and are spaced for the simulated rollout. Departures push back from representative concourse stands (or simulated fallback stands) and request clearance at each runway crossing and before takeoff. Ground also needs your clearance to take arrivals across a runway after handoff.',
    intro: 'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s.',
    active: ['01L', '01R', '28L', '28R'],
    date: day.date,
    scheduleNote:
      'Strip times show the recorded local times from September 30, 2026. Gate labels are historical (≈ inferred); in-game stand positions are approximate. Simulated arrivals on the same runway are spaced at least 60 seconds apart.',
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
