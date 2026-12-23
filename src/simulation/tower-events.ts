import { choosePhrasing } from '../radio/phraseology/variations.ts';
import type { Mission } from '../scenarios/scenario.ts';
import {
  groundCheckIn as checkIn,
  groundReadback as readback,
} from './ground-radio.ts';
import type { Aircraft, Shift, CommandIntent } from './types.ts';
import { pilotMessage } from '../radio/phraseology/pilot-radio.ts';
import { aircraftOrder } from './movement/snapshot.ts';

export function createTowerEvents(mission: Mission) {
  const info = (s: Shift, text: string, id?: string, kind = 'info') =>
    s.events.push({ kind, text, t: s.t, id });
  function radioCue(
    s: Shift,
    p: Aircraft,
    key: string,
    kind = 'request',
    cause?: string,
    rwy = p.rwy,
    holdRunway?: string,
    crossingRunways?: string[],
  ) {
    const busy = s.lastPilotCallAt !== undefined && s.t - s.lastPilotCallAt < 8;
    const phrasing = choosePhrasing(p.id, key, busy);
    const m = pilotMessage(
      p.id,
      key,
      cause,
      rwy,
      mission,
      holdRunway,
      phrasing,
      crossingRunways,
    );
    if (m) {
      s.events.push({ ...m, kind, t: s.t });
      if (key !== 'again' && key !== 'unableExit') s.lastPilotCallAt = s.t;
    }
    return m;
  }
  function groundReadback(s: Shift, p: Aircraft, intent: CommandIntent) {
    const event = readback(p, intent, mission);
    if (event) s.events.push({ ...event, kind: 'clearance', t: s.t });
    return event;
  }
  function groundCheckIn(s: Shift, p: Aircraft) {
    const event = checkIn(p, mission);
    if (event) s.events.push({ ...event, kind: 'request', t: s.t });
  }
  function activate(s: Shift) {
    s.recording.activated = true;
    info(
      s,
      s.controlMode === 'ground'
        ? mission.airport.city +
            ' Ground. Coordinate taxi and handoffs with Tower.'
        : mission.intro,
    );
    for (const p of Object.values(s.planes).sort(aircraftOrder))
      if (p.groundRequest) groundCheckIn(s, p);
      else if (p.controller === 'tower' && p.phase !== 'taxiIn')
        radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
  }
  function startGoAround(s: Shift, p: Aircraft, cause: string) {
    p.phase = 'goaround';
    p.clear = null;
    return radioCue(
      s,
      p,
      'goAround',
      cause === 'ordered' ? 'clearance' : 'request',
      cause,
    );
  }

  return {
    info,
    radioCue,
    activate,
    startGoAround,
    groundReadback,
    groundCheckIn,
  };
}
