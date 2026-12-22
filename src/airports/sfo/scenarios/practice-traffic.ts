import { sfo } from '../airport.ts';
import { representativeAppearance } from '../../../aircraft/catalog.ts';
import type { ScenarioFlight } from '../../../scenarios/scenario.ts';

// Wed 2026-12-16 published SFO local timetable snapshot. Runways and
// compressed scenario spawn timing are game inputs, not historical observations.
export const sfoScheduleDate = '2026-12-16';
export const practiceFlights: ScenarioFlight[] = [
  {
    id: 'SINGAPORE 32',
    rwy: '28R',
    due: 0,
    appearance: { equipment: 'singapore-a350' },
    from: 'SIN',
    to: sfo.code,
    type: 'A359',
    color: '#ebbd68',
    arrival: true,
    arrivalStand: 'concourse-a',
    scheduledLocal: '07:50',
  },
  {
    id: 'UNITED 234',
    rwy: '28L',
    due: 0,
    appearance: { equipment: 'united-b787' },
    departureStand: 'united-stand',
    from: sfo.code,
    to: 'CTS',
    type: 'B789',
    color: '#76a5f7',
    scheduledLocal: '10:30',
  },
  {
    id: 'UNITED 876',
    rwy: '28R',
    due: 68,
    appearance: representativeAppearance('B772', 'UAL'),
    from: 'HND',
    to: sfo.code,
    type: 'B772',
    color: '#76a5f7',
    arrival: true,
    arrivalStand: 'concourse-g',
    scheduledLocal: '11:15',
  },
  {
    id: 'JETBLUE 2634',
    rwy: '28L',
    due: 145,
    appearance: { equipment: 'jetblue-a320' },
    departureStand: 'jetblue-stand',
    from: sfo.code,
    to: 'BOS',
    type: 'A21N',
    color: '#9fc1f0',
    scheduledLocal: '10:30',
  },
];
