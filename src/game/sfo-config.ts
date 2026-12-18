import { type Airport, defineScenario } from './scenario.ts';
import {
  BANK_MODE,
  BANK_DATE,
  BANK_START,
  BANK_DURATION,
  bankFlights,
  bankFleet,
  CHECK_IN,
  APPROACH_SPEED,
} from './sfo-bank.ts';
import { sfoRoster, sfoScheduleDate } from './sfo-roster.ts';
import { SFO_TAXI_ROUTES } from './sfo-taxi-routes.ts';

// Metres east/south of the diagram reference point. Opposite directions
// use the same physical pavement. Layout offsets are measured from its end.
export const sfo: Airport = {
  code: 'SFO',
  name: 'San Francisco International',
  city: 'San Francisco',
  frequency: '118.700',
  groundFrequency: '121.8',
  departure: 'NorCal Departure',
  departureAliases: ['Nor Cal Departure', 'Northern California Departure'],
  pavements: {
    '28R': { start: [-1805, -1128], end: [1390, 561] },
    '28L': { start: [-1779, -856], end: [1284, 764] },
    '19L': { start: [-716, 1362], end: [512, -973] },
    '19R': { start: [-882, 1187], end: [203, -878] },
  },
  directions: {
    '28L': { pavement: '28L', axis: '28', routes: SFO_TAXI_ROUTES['28L'] },
    '28R': {
      pavement: '28R',
      axis: '28',
      cross: '28L',
      routes: SFO_TAXI_ROUTES['28R'],
    },
    '01L': {
      pavement: '19R',
      axis: '01',
      reverse: true,
      taxiIn: true,
      routes: SFO_TAXI_ROUTES['01L'],
    },
    '01R': {
      pavement: '19L',
      axis: '01',
      reverse: true,
      taxiIn: true,
      side: -1,
      routes: SFO_TAXI_ROUTES['01R'],
    },
  },
  taxi: {
    hold: 100,
    queue: 180,
    entry: [
      [0, 42],
      [-19, 12],
      [-45, 0],
    ],
    turnoff: [
      [-22, 17],
      [-43, 52],
      [-51, 104],
    ],
    apron: [
      [-129, 121],
      [-241, 121],
    ],
  },
  layout: { threshold: 340, entry: 110, exit: 1740, lateExit: 2280, clear: 58 },
  view: { x: -960, z: 760, height: 67, pan: 1.24, mobilePan: 0.89, zoom: 0.84 },
  camera: { x: -1064.5, z: 269.4, y: 67 },
  exhibits: [
    ['jetblue-a320', -956, -194, 2.24],
    ['united-b787', -577, 168, -2.54],
    ['singapore-a350', -1570, 265, -0.62],
    ['united-b737', -1441, -242, 0.7],
  ],
};
const bounds = { xMin: -2400, xMax: 4700, zMin: -2400, zMax: 3300 };
export const bank = defineScenario({
  id: BANK_MODE,
  airport: sfo,
  title: 'SFO · Evening Bank',
  brief:
    'Sep 30, 2026 · 17:00–18:00 PDT · 76 flights · Strip times are recorded operations. Play 16:57–18:03 with warm-up and recovery. Arrivals call at 6.5 NM. Departures queue 90 seconds early on the 01s and 28s.',
  guide:
    'Use the assigned runway, for example “runway zero one right”. Wait for departures to reach the hold. Check intersecting traffic before takeoff or crossing. Enter the 01s via Mike, 28R via Charlie Two, and 28L via Foxtrot Two. Arrivals can use Tango or Delta on either 28, or Echo on 28L. Strip times show recorded movements in PDT.',
  intro:
    'SFO tower. Arrivals on the 28s. Departures on the 01s and 28s. Strip times are references.',
  summary: 'Sep 30 · 17:00–18:00 PDT · 76 recorded operations',
  active: ['01L', '01R', '28L', '28R'],
  date: BANK_DATE,
  boardDate: 'SEP 30 · PDT',
  start: BANK_START,
  duration: BANK_DURATION,
  fullDuration: true,
  rollingBoard: true,
  approach: APPROACH_SPEED,
  checkIn: CHECK_IN,
  shortFinal: APPROACH_SPEED * 45,
  bounds: { ...bounds, xMax: 12700, zMax: 6900 },
  fleet: bankFleet,
  seeds: bankFlights.map((f) => f.seed),
});
export const practice = defineScenario({
  id: 'sfoPacific',
  airport: sfo,
  title: 'Practice',
  brief:
    'Four flights · Dec 16 timetable. Singapore and Haneda arrivals use 28R. Departures to Sapporo and Boston use 28L. Traffic spacing is compressed.',
  guide:
    'Try “Singapore three two, runway two eight right, cleared to land” or select SIA32 and Clear to land. Departures enter 28L via Foxtrot Two. On rollout, try “exit at Tango” or “exit at Delta”.',
  intro:
    'SFO tower. Runways 28 Left and 28 Right. Use the runway on each flight strip.',
  active: ['28L', '28R'],
  date: sfoScheduleDate,
  boardDate: 'DEC 16 · PST',
  start: 7 * 3600 + 49 * 60,
  duration: 310,
  approach: 64,
  checkIn: 3900,
  shortFinal: 1800,
  bounds,
  allowUnscopedRadio: true,
  fleet: sfoRoster,
  seeds: [
    ['SINGAPORE 32', '28R', 0],
    ['UNITED 234', '28L', 0],
    ['UNITED 876', '28R', 68],
    ['JETBLUE 2634', '28L', 43],
  ],
});
