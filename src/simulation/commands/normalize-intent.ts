import { validCommandPace } from '../../radio/phraseology/pace.ts';
import { isGroundDispatch } from '../ground/dispatch.ts';
import { isPaceAction } from './pace.ts';
import { pendingFor } from './amendments.ts';
import type { Aircraft, CommandIntent, Shift } from '../types.ts';

export const crossingTarget = (p: Aircraft) =>
  p.holdShortRunway ?? p.nextCrossingRunway;

const independentPace = (action: string) =>
  isPaceAction(action) ||
  action === 'groundKeepSpeedUp' ||
  action === 'groundExpediteCrossing';

export function validGroundQualifiers(intent: CommandIntent) {
  if (!('action' in intent))
    return !('holdRunway' in intent || 'yieldAt' in intent);
  return (
    (intent.holdRunway === undefined || intent.action === 'taxi') &&
    (intent.yieldAt === undefined || intent.action === 'taxiAfter')
  );
}

export function normalizeIntent(
  s: Shift,
  p: Aircraft,
  intent: CommandIntent,
): CommandIntent | { error: string } {
  if (!('action' in intent)) return intent;
  const { action, pace, destination, runway } = intent;
  if (!validCommandPace(action, pace))
    return { error: 'Say again the full instruction.' };
  if (independentPace(action) && pendingFor(s, p.id))
    return { error: 'Unable, still reading back the previous clearance.' };
  if (isGroundDispatch(intent)) return intent;
  if (runway && action !== 'expediteCrossing' && runway !== p.rwy)
    return { error: p.id + ' is assigned runway ' + p.rwy + '.' };
  if (action === 'exit')
    return { actions: [{ action, exit: destination ?? 'when able' }] };
  if (action === 'hold' || action === 'cross')
    return {
      actions: [{ action, runway: destination ?? crossingTarget(p) ?? p.rwy }],
    };
  if (action === 'handoffGround') return { actions: [{ action }] };
  if (isPaceAction(action))
    return destination === undefined
      ? intent
      : { error: 'Say again the full instruction.' };
  return {
    action,
    runway: p.rwy,
    ...(pace ? { pace } : {}),
    ...(destination !== undefined ? { destination } : {}),
  };
}
