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
    'Try “Singapore three two, runway two eight right, cleared to land” or select SIA32 and Clear to land. On rollout, choose Exit at Tango. Check 28L and clear the aircraft across when safe, then select Contact ground. If handed off early, the pilot returns to Tower to request the crossing. Clear departures across each runway. At the departure runway, watch for HOLD on the strip. Pilots monitor Tower silently until you call them.',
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
