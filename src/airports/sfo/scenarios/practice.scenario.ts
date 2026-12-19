import { sfo, sfoBounds } from '../airport.ts';
import { defineScenario } from '../../../game/scenario.ts';
import { practiceFlights, sfoScheduleDate } from './practice-traffic.ts';

export const practice = defineScenario({
  id: 'sfoPacific',
  airport: sfo,
  title: 'Practice',
  brief: '4 flights · Departures taxi from the gate',
  guide:
    'Try “Singapore three two, runway two eight right, cleared to land” or select SIA32 and Clear to land. Departures call Tower when holding short of 28L at Foxtrot Two. On rollout, try “exit at Tango” or “exit at Delta”.',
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
  shortFinal: 1800,
  bounds: sfoBounds,
  allowUnscopedRadio: true,
  traffic: practiceFlights,
});

export default practice;
