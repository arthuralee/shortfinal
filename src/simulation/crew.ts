import { flightSample } from '../flight-sample.ts';
import type { Aircraft, Shift } from './types.ts';

// Independent draws keep a change in traffic or tick order from changing another crew.
export function crewSample(s: Shift, p: Aircraft, trait: string) {
  return flightSample((s.recording.seed ?? 0) + '/' + p.id, trait);
}

// Unseeded recordings predate discretionary pilot requests.
export function crewRequests(
  s: Shift,
  p: Aircraft,
  trait: string,
  chance: number,
) {
  return s.recording.seed !== undefined && crewSample(s, p, trait) < chance;
}

export function beginTakeoffRoll(s: Shift, p: Aircraft) {
  p.phase = 'rolling';
  const delay = 1 + 3 * crewSample(s, p, 'thrust');
  p.thrustAt =
    s.t +
    (p.departureUrgency === 'immediate'
      ? 0
      : p.departureUrgency === 'minimumDelay'
        ? 0.5
        : p.motion.groundSpeed > 0
          ? delay / 2
          : delay);
}

export function exitTaxiSpeed(s: Shift, p: Aircraft) {
  const speed = p.motion.perf.taxi;
  return p.phase === 'exiting'
    ? speed * (0.8 + 0.2 * crewSample(s, p, 'vacate'))
    : speed;
}

export function finishPushback(s: Shift, p: Aircraft) {
  p.controller = 'ground';
  p.phase = 'taxiIn';
  p.groundRequest = 'taxi';
  // A gameplay estimate. The sampled calls establish the reason, not a rate.
  if (s.recording.taxiDelays && crewRequests(s, p, 'final-weights', 0.025))
    p.taxiReadyAt =
      s.t + 30 + Math.round(45 * crewSample(s, p, 'weights-time'));
}

export function finishDepartureTaxi(s: Shift, p: Aircraft) {
  p.phase = 'holding';
  p.departureHoldAt = s.t;
  delete p.keepTaxiSpeed;
  // Longer taxis already give the crew time to finish the before-takeoff checks.
  if (s.t - p.due < 240 && crewRequests(s, p, 'checklist', 0.025))
    p.readyAt = s.t + 30 + Math.round(30 * crewSample(s, p, 'checklist-time'));
}
