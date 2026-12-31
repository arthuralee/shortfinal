import type { Aircraft, CommandIntent, CommandResult } from '../types.ts';

type DispatchIntent = Extract<CommandIntent, { action: string }> & {
  action: (typeof groundActions)[number];
};

export const groundActions = [
  'holdPushback',
  'releasePushback',
  'taxi',
  'taxiAfter',
  'holdTaxi',
  'resumeTaxi',
  'disregardGround',
  'reviseTaxi',
  'holdShortTaxiway',
  'giveWay',
  'follow',
  'contactTower',
  'monitorTower',
  'crossInactive',
  'groundKeepSpeedUp',
  'groundExpediteCrossing',
] as const;

export function isGroundDispatch(
  intent: CommandIntent,
): intent is DispatchIntent {
  return (
    'action' in intent &&
    groundActions.some((action) => action === intent.action)
  );
}

export function applyGroundDispatch(
  aircraft: Aircraft,
  intent: Pick<DispatchIntent, 'destination' | 'runway'> & {
    action: 'holdPushback' | 'releasePushback';
  },
): CommandResult {
  if (intent.destination !== undefined || intent.runway !== undefined)
    return {
      error: 'Pushback instructions do not take a runway or destination.',
    };
  if (
    aircraft.controller !== 'ramp' ||
    aircraft.arrival ||
    aircraft.phase !== 'gate' ||
    aircraft.pushbackAt === undefined
  )
    return {
      error: 'Pushback instructions apply to departures at their gate.',
    };

  if (intent.action === 'holdPushback') {
    if (aircraft.pushbackHeld) return { error: 'Pushback is already held.' };
    aircraft.pushbackHeld = true;
    return { text: 'Pushback held.' };
  }
  if (!aircraft.pushbackHeld) return { error: 'Pushback is already released.' };
  delete aircraft.pushbackHeld;
  return { text: 'Pushback released.' };
}
