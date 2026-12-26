import type { Aircraft, Shift } from '../types.ts';

// Start settling at 500 ft AGL. The extra ten knots can be shed well before
// touchdown at the existing approach deceleration rate.
const STABLE_APPROACH_HEIGHT = 152.4;
const EXTRA_APPROACH_SPEED = 5;

export function canKeepApproachSpeed(p: Aircraft) {
  return p.phase === 'final' && p.motion.y > STABLE_APPROACH_HEIGHT;
}

export function approachSpeed(p: Aircraft) {
  return (
    p.motion.perf.approach +
    (p.keepApproachSpeed && canKeepApproachSpeed(p) ? EXTRA_APPROACH_SPEED : 0)
  );
}

export function movingTaxi(p: Aircraft) {
  return (
    p.motion.route.length > 0 &&
    !p.taxiHeld &&
    !p.groundRequest &&
    (p.phase === 'taxi' || p.phase === 'taxiIn')
  );
}

export function surfacePaceSpeed(p: Aircraft, normal: number) {
  if (p.phase === 'exiting' && p.expediteVacating)
    return Math.min(p.motion.perf.taxi + 1, p.motion.perf.exitSpeed);
  if (
    (p.phase === 'crossing' && p.expediteCrossing) ||
    (movingTaxi(p) && p.keepTaxiSpeed)
  )
    return Math.min(normal + 1.5, 13, p.motion.perf.exitSpeed);
  return normal;
}

export function shortenTakeoffDelay(s: Shift, p: Aircraft) {
  if (p.thrustAt !== undefined) p.thrustAt = Math.min(p.thrustAt, s.t + 0.5);
}
