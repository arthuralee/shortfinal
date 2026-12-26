import type { Aircraft, Shift } from './types.ts';
import { MIN_SEPARATION } from './movement/aircraft-dynamics.ts';

export function newEvaluation() {
  return {
    arrivals: 0,
    departures: 0,
    nearMisses: 0,
    unscoredPasses: 0,
    unscoredConflicts: 0,
    closePairs: [] as string[],
  };
}
export function creditMovement(s: Shift, kind: 'arrivals' | 'departures') {
  s.evaluation[kind]++;
  s.moved++;
  s.score += 100;
}

function playerInvolved(s: Shift, a: Aircraft, b: Aircraft) {
  const mode = s.controlMode ?? 'tower';
  const controls = (p: Aircraft) =>
    p.controller === 'tower'
      ? mode !== 'ground'
      : p.controller === 'ground' && mode !== 'tower';
  return controls(a) || controls(b);
}
export function runwayConflict(s: Shift, a: Aircraft, b: Aircraft) {
  s.conflicts++;
  if (playerInvolved(s, a, b)) s.score -= 25;
  else s.evaluation.unscoredConflicts++;
}

// Rollout speed stays on the aircraft after it turns off. Once on a
// taxi route only groundSpeed describes its motion.
function speed(p: Aircraft) {
  switch (p.phase) {
    case 'final':
    case 'airborne':
    case 'goaround':
    case 'departed':
    case 'rolling':
      return p.spd;
    default:
      return p.groundSpeed;
  }
}
// A projected conflict is a warning. A close pass needs actual three-dimensional
// proximity at speed. Hysteresis prevents repeated penalties near the boundary.
export function closePass(
  s: Shift,
  a: Aircraft,
  b: Aircraft,
  squared: number,
  active: string[],
) {
  if (squared >= 90 ** 2 || squared < MIN_SEPARATION ** 2) return false;
  const pair = JSON.stringify([a.id, b.id].sort());
  if (s.evaluation.closePairs.includes(pair)) {
    active.push(pair);
    return false;
  }
  if (squared >= 65 ** 2 || Math.max(speed(a), speed(b)) < 15) return false;
  active.push(pair);
  s.evaluation.nearMisses++;
  if (playerInvolved(s, a, b)) s.score -= 150;
  else s.evaluation.unscoredPasses++;
  return true;
}
export type EvaluationState = Pick<
  Shift,
  | 'score'
  | 'moved'
  | 'total'
  | 'evaluation'
  | 'separationFailure'
  | 'recording'
  | 'finished'
  | 'continuous'
>;
export const movementTarget = (total: number) => Math.ceil(0.75 * total);
export function evaluate(s: EvaluationState) {
  const failed = !!s.separationFailure;
  const points = failed ? 0 : Math.max(0, s.score);
  const rated = !!s.total && s.finished && !s.continuous && !s.recording.ended;
  const target = movementTarget(s.total);
  const assessed = s.evaluation.nearMisses - s.evaluation.unscoredPasses;
  const stars =
    failed || !s.moved
      ? 0
      : s.moved >= target && !assessed
        ? 3
        : s.moved >= Math.ceil(0.5 * s.total)
          ? 2
          : 1;
  return { points, target, stars: rated ? stars : undefined };
}
