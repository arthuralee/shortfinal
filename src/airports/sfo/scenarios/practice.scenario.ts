import { sfo, sfoBounds } from '../airport.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { practiceFlights, sfoScheduleDate } from './practice-traffic.ts';

export const practice = defineScenario({
  id: 'sfoPacific',
  airport: sfo,
  title: 'Practice',
  brief: '4 flights · Departures taxi from the gate',
  objective: 'Land arrivals and coordinate runway crossings with Ground.',
  guide:
    'Start with Singapore 32. Clear it to land on 28R, then give it the Tango exit. Check 28L before clearing the crossing. Once it’s across, hand it to Ground.',
  intro:
    'SFO tower. Runways 28 Left and 28 Right. Use the runway on each flight strip.',
  active: ['28L', '28R'],
  date: sfoScheduleDate,
  scheduleNote: `Reference times are from the ${sfoScheduleDate} timetable. The practice shift compresses spawn timing.`,
  boardDate: 'DEC 16 · PST',
  start: 7 * 3600 + 49 * 60,
  duration: 510,
  approach: 64,
  checkIn: 3900,
  bounds: sfoBounds,
  traffic: practiceFlights,
});

export default practice;
