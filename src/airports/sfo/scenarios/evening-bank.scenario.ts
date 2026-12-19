import { sfo, sfoBounds } from '../airport.ts';
import { defineScenario } from '../../../game/scenario.ts';
import {
  BANK_MODE,
  BANK_DATE,
  BANK_START,
  BANK_DURATION,
  bankFlights,
  CHECK_IN,
  APPROACH_SPEED,
} from './evening-bank-traffic.ts';

export const bank = defineScenario({
  id: BANK_MODE,
  default: true,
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
  scheduleNote: `Reference times are recorded runway operations from ${BANK_DATE}. Aircraft check in earlier in the simulation.`,
  boardDate: 'SEP 30 · PDT',
  start: BANK_START,
  duration: BANK_DURATION,
  fullDuration: true,
  rollingBoard: true,
  approach: APPROACH_SPEED,
  checkIn: CHECK_IN,
  shortFinal: APPROACH_SPEED * 45,
  bounds: { ...sfoBounds, xMax: 12700, zMax: 6900 },
  traffic: bankFlights,
});

export default bank;
