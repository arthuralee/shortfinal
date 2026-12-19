import { sfo, sfoBounds } from '../airport.ts';
import { airframeFor, equipment } from '../../../game/fleet.ts';
import {
  buildScheduleWindow,
  type RecordedSchedule,
} from '../../../game/scenario.ts';
import { recordedAppearance } from './recorded-appearance.ts';
import day from './sfo-day.json' with { type: 'json' };

const CHECK_IN = 6.5 * 1852;
const APPROACH_SPEED = 64;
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
    return {
      id: 'SFO-' + operation,
      callsign: carrier + ' ' + flight.slice(carrier.length),
      flight,
      operation,
      second,
      arrival,
      rwy: runway,
      due: second - (arrival ? CHECK_IN / APPROACH_SPEED : 90),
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
      'The shift opens four minutes before the selected window and stays open four minutes after it. Arrivals check in at 6.5 NM. Departures begin staging 90 seconds before their recorded runway time. Use the assigned runway shown on the strip.',
    intro: 'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s.',
    active: ['01L', '01R', '28L', '28R'],
    date: day.date,
    scheduleNote:
      'Recorded runway movements from September 30, 2026. Strip times are local.',
    boardDate: 'SEP 30 · PDT',
    fullDuration: true,
    rollingBoard: true,
    approach: APPROACH_SPEED,
    checkIn: CHECK_IN,
    shortFinal: APPROACH_SPEED * 45,
    bounds: { ...sfoBounds, xMax: 12700, zMax: 6900 },
    recordedSchedule: schedule,
  },
  initial.start,
  initial.minutes,
);
