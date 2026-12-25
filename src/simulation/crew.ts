import { flightSample } from '../flight-sample.ts';
import type { Aircraft, Shift } from './types.ts';

// Independent draws keep a change in traffic or tick order from changing another crew.
export function crewSample(s: Shift, p: Aircraft, trait: string) {
  return flightSample((s.recording.seed ?? 0) + '/' + p.id, trait);
}

export function beginTakeoffRoll(s: Shift, p: Aircraft) {
  p.phase = 'rolling';
  p.thrustAt = s.t + 1 + 3 * crewSample(s, p, 'thrust');
}

export function exitTaxiSpeed(s: Shift, p: Aircraft) {
  const speed = p.motion.perf.taxi;
  return p.phase === 'exiting'
    ? speed * (0.8 + 0.2 * crewSample(s, p, 'vacate'))
    : speed;
}
