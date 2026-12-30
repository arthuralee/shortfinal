import type { Airport } from '../../airports/types.ts';
import {
  buildScheduleWindow,
  defineScenario,
  type Scenario,
} from '../../scenarios/scenario.ts';

export function airport(): Airport {
  return {
    code: 'VAL',
    name: 'Valley Field',
    city: 'Valley',
    frequency: '120.300',
    departure: 'Valley Departure',
    pavements: {
      primary: { start: [0, 0], end: [1550, 0] },
      near: { start: [0, -200], end: [1550, -200] },
      far: { start: [0, -410], end: [1550, -360] },
      perpendicular: { start: [750, -115], end: [750, 300] },
    },
    directions: {
      '27': {
        pavement: 'primary',
        layout: {
          threshold: 110,
          entry: 90,
          exit: 690,
          lateExit: 1020,
          clear: 48,
        },
        taxiIn: true,
        exitSide: -1,
      },
      '09': {
        pavement: 'primary',
        reverse: true,
        layout: {
          threshold: 170,
          entry: 110,
          exit: 730,
          lateExit: 1070,
          clear: 62,
        },
      },
      '26': { pavement: 'near' },
      '25': { pavement: 'far' },
      '18': {
        pavement: 'perpendicular',
        routes: {
          entry: { queue: [[370, 90]], feed: [[370, 75]], line: [[350, 0]] },
          exits: {},
        },
        layout: { threshold: 60 },
      },
    },
    taxi: {
      hold: 100,
      queue: 180,
      entry: [
        [0, 40],
        [-20, 12],
        [-40, 0],
      ],
      turnoff: [
        [-20, 12],
        [-40, 45],
        [-55, 95],
      ],
      apron: [
        [-120, 120],
        [-200, 120],
      ],
    },
    layout: { threshold: 130, entry: 95, exit: 710, lateExit: 1000, clear: 45 },
    view: { x: 20, height: 45, z: 250, pan: 0, mobilePan: 0, zoom: 1 },
  };
}

export function scenario(
  airport: Airport,
  traffic: Scenario['traffic'] = [],
  active = ['27', '09', '18'],
) {
  return defineScenario({
    airport,
    id: 'valley',
    title: 'Valley Field',
    brief: '',
    guide: '',
    intro: 'Valley Tower',
    date: '2026-01-01',
    boardDate: 'JAN 1',
    active,
    start: 0,
    duration: 300,
    approach: 45,
    checkIn: 4000,
    bounds: { xMin: -4500, xMax: 4500, zMin: -750, zMax: 750 },
    traffic,
  });
}

export function valleyDepartureEntries(): Airport {
  const field = airport();
  field.directions['27'].routes = {
    entry: {
      name: 'Z',
      queue: [[1430, 100]],
      feed: [[1460, 100]],
      line: [
        [1450, 50],
        [1430, 0],
      ],
    },
    alternateEntries: {
      N2: {
        queue: [[1200, 100]],
        feed: [[1260, 100]],
        line: [
          [1250, 50],
          [1230, 0],
        ],
      },
    },
  };
  field.ground = {
    stands: {
      north: { pushback: 'push', departures: { '27': ['inner', 'end'] } },
    },
    segments: {
      push: [
        [1000, 160],
        [1000, 100],
      ],
      inner: [
        [1000, 100],
        [1260, 100],
      ],
      end: [
        [1260, 100],
        [1460, 100],
      ],
    },
    turns: { push: ['inner'], inner: ['end'] },
    taxiways: { inner: ['B'], end: ['B'] },
    departureEntries: { '27': { inner: 'N2' } },
  };
  return field;
}

const field = airport();
field.directions['27'].routes = {
  entry: { queue: [[1430, 100]], feed: [[1460, 100]], line: [[1420, 0]] },
  exits: {
    Z7: {
      exit: [
        [480, 0],
        [458, -20],
        [435, -95],
      ],
      crossings: [
        { runway: '26', points: [[435, -255]] },
        { runway: '25', points: [[435, -475]] },
      ],
      ground: [[350, -490]],
    },
  },
};

export const valleyFlights = [
  {
    id: 'valley-arrival',
    callsign: 'UAL 55',
    rwy: '27',
    arrival: true,
    due: 0,
    type: 'AT72',
    color: '#fff',
  },
  {
    id: 'valley-departure',
    callsign: 'UAL 55',
    rwy: '09',
    due: 150,
    type: 'DH8D',
    color: '#fff',
  },
] satisfies Scenario['traffic'];

export const valleyExpansion = scenario(field, valleyFlights);

const recordedStart = 8 * 60;
export const valleyRecorded = buildScheduleWindow(
  {
    ...valleyExpansion,
    id: 'valley-recorded',
    recordedSchedule: {
      flights: valleyFlights.map((flight) => ({
        ...flight,
        due: recordedStart * 60 + flight.due,
        second: recordedStart * 60 + flight.due + 60,
      })),
      presets: [{ label: 'Morning', start: recordedStart, minutes: 2 }],
      timeZoneLabel: 'Local',
    },
  },
  recordedStart,
  2,
);
