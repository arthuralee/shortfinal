import { sfo, sfoBounds } from '../airport.ts';
import { createAirportGeometry } from '../../geometry.ts';
import {
  GATE_WAIT,
  PUSHBACK_SPEED,
} from '../../../simulation/movement/aircraft-dynamics.ts';
import { performanceFor } from '../../../aircraft/performance.ts';
import {
  buildScheduleWindow,
  type RecordedSchedule,
} from '../../../scenarios/scenario.ts';
import { recordedAppearance } from './recorded-appearance.ts';
import {
  arrivalStandFor,
  concourseStand,
  historicalArrivals,
  historicalDepartures,
} from './recorded-gates.ts';
import day from './sfo-day.json' with { type: 'json' };

const CHECK_IN = 6.5 * 1852;
const FALLBACK_APPROACH_SPEED = 64;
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

const DEPARTURE_BUFFER = 60;
const departureLeadTimes = new Map<string, number>();
function departureLeadTime(stand: string, runway: string, taxiSpeed: number) {
  const key = stand + '/' + runway + '/' + taxiSpeed;
  const cached = departureLeadTimes.get(key);
  if (cached !== undefined) return cached;
  const route = groundDeparture(stand, runway);
  const travelTime =
    route.pushbackLength / PUSHBACK_SPEED + route.length / taxiSpeed;
  const lead = GATE_WAIT + Math.ceil(travelTime) + DEPARTURE_BUFFER;
  departureLeadTimes.set(key, lead);
  return lead;
}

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
    const performance = performanceFor(type, FALLBACK_APPROACH_SPEED);
    let simulatedTime = second;
    if (arrival) {
      simulatedTime = Math.max(
        second,
        (lastArrival.get(runway) ?? -Infinity) + ARRIVAL_SPACING,
      );
      lastArrival.set(runway, simulatedTime);
    }
    const historicalGate = (
      arrival ? historicalArrivals : historicalDepartures
    ).get(operation);
    const gate = historicalGate?.gate;
    const stand = arrival
      ? arrivalStandFor(op, gate)
      : gate
        ? concourseStand(gate)
        : fallbackStands[runway];
    return {
      id: 'SFO-' + operation,
      operator: carrier,
      callsign: carrier + ' ' + flight.slice(carrier.length),
      flight,
      operation,
      second,
      arrival,
      rwy: runway,
      due:
        simulatedTime -
        (arrival
          ? CHECK_IN / performance.approach
          : departureLeadTime(stand, runway, performance.taxi)),
      ...(arrival
        ? { arrivalStand: stand, arrivalGate: historicalGate }
        : { departureStand: stand, departureGate: historicalGate }),
      type,
      appearance: recordedAppearance(operation, carrier, type),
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
      'Presets open at the first check-in. Custom shifts open four minutes before the selected window. Shifts stay open four minutes after it. If only automated parking remains, the simulation can run up to four more minutes. Arrivals check in at 6.5 NM and are spaced for the simulated rollout. Departures request runway crossings, then monitor Tower silently at their departure runway. Watch for HOLD on the strip. You can ask “ready for immediate?” before issuing a clearance. Arrivals handed off early return to Tower for a crossing clearance. Transfer them back to Ground after crossing.',
    intro: 'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s.',
    active: ['01L', '01R', '28L', '28R'],
    date: day.date,
    scheduleNote:
      'Strip times show the recorded local times from September 30, 2026. Gate labels come from the public records. ≈ marks an inferred gate and SIM marks a simulated assignment. The simulator spaces touchdowns on each runway at least 60 seconds apart.',
    boardDate: 'SEP 30 · PDT',
    fullDuration: true,
    parkingGrace: 240,
    rollingBoard: true,
    approach: FALLBACK_APPROACH_SPEED,
    checkIn: CHECK_IN,
    bounds: { ...sfoBounds, xMax: 12700, zMax: 6900 },
    recordedSchedule: schedule,
  },
  initial.start,
  initial.minutes,
);
