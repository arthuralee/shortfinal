import {
  canKeepApproachSpeed,
  movingTaxi,
  shortenTakeoffDelay,
} from '../movement/pace.ts';
import type { Aircraft, CommandPace, CommandResult, Shift } from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import type { paceInstructions } from '../../radio/phraseology/pace.ts';

export type PaceAction = keyof typeof paceInstructions;

export function isPaceAction(action: string): action is PaceAction {
  return (
    action === 'expediteCrossing' ||
    action === 'expediteVacating' ||
    action === 'keepSpeedUp' ||
    action === 'minimumRunwayDelay'
  );
}

const unavailable = { error: 'Unable to comply from our current position.' };
const accepted = { text: 'Instruction applied.' };

export function applyPace(
  s: Shift,
  p: Aircraft,
  action: PaceAction,
  runway?: string,
): CommandResult {
  if (action === 'expediteCrossing') {
    if (
      p.phase !== 'crossing' ||
      !p.crossingRunway ||
      (runway && runway !== p.crossingRunway)
    )
      return unavailable;
    p.expediteCrossing = true;
    return accepted;
  }
  if (action === 'keepSpeedUp') {
    if (canKeepApproachSpeed(p)) p.keepApproachSpeed = true;
    else if (movingTaxi(p)) p.keepTaxiSpeed = true;
    else if (p.phase === 'crossing') p.expediteCrossing = true;
    else if (p.phase === 'exiting') p.expediteVacating = true;
    else return unavailable;
    return accepted;
  }
  if (p.arrival && (p.phase === 'rolling' || p.phase === 'exiting')) {
    p.expediteVacating = true;
    return accepted;
  }
  if (
    action === 'minimumRunwayDelay' &&
    !p.arrival &&
    ['lineup', 'takeoff'].includes(p.clear ?? '') &&
    ['turning', 'lined', 'rolling'].includes(p.phase)
  ) {
    p.departureUrgency = 'minimumDelay';
    if (p.clear === 'takeoff') shortenTakeoffDelay(s, p);
    return accepted;
  }
  return unavailable;
}

export function applyTowerPace(
  s: Shift,
  p: Aircraft,
  a: PaceAction,
  runway: string | undefined,
  readBack: boolean,
  radioCue: ReturnType<typeof createTowerEvents>['radioCue'],
): CommandResult {
  if (
    p.controller !== 'tower' &&
    !(a === 'expediteCrossing' && p.phase === 'crossing' && !p.manualGround)
  )
    return { error: 'Unable in our current position.' };
  const result = applyPace(s, p, a, runway);
  if (result.error) return result;
  const reply = readBack
    ? radioCue(
        s,
        p,
        a,
        'clearance',
        undefined,
        a === 'expediteCrossing' ? p.crossingRunway : p.rwy,
      )
    : null;
  return { text: reply?.text ?? result.text };
}

export function applyClearancePace(
  p: Aircraft,
  action: string,
  pace?: CommandPace,
) {
  if (pace === 'keepSpeedUp') {
    if (!canKeepApproachSpeed(p))
      return { error: 'Unable to keep our speed up this close to landing.' };
    p.keepApproachSpeed = true;
  } else if (pace === 'immediate' || pace === 'minimumDelay') {
    p.departureUrgency = pace;
  } else if (action === 'lineup') {
    delete p.departureUrgency;
  }
}
