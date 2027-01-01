import {
  isArrivalCrossing,
  isDepartureCrossing,
} from '../../scenarios/crossings.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import type { PilotPhrase } from './pilot-radio.ts';
import type { CommandPace } from '../../simulation/types.ts';

export const paceInstructions = {
  expediteCrossing: 'expedite crossing',
  expediteVacating: 'expedite vacating the runway',
  keepSpeedUp: 'keep your speed up',
  minimumRunwayDelay: 'minimum delay on the runway',
} as const;

export const paceReadbacks = {
  expediteVacating: 'Expediting off the runway',
  keepSpeedUp: 'Keeping our speed up',
  minimumRunwayDelay: 'Minimum delay on the runway',
};

const minimumDelay = / (?:and )?minimum delay on (?:the )?runway$/;
const keepSpeed = / (?:and )?keep (?:your )?speed up$/;
const withoutDelay = /^without delay | (?:and )?without delay$/;

export function towerPace(words: string): {
  words: string;
  pace?: CommandPace;
} {
  if (minimumDelay.test(words))
    return { words: words.replace(minimumDelay, ''), pace: 'minimumDelay' };
  if (keepSpeed.test(words))
    return { words: words.replace(keepSpeed, ''), pace: 'keepSpeedUp' };
  if (withoutDelay.test(words))
    return { words: words.replace(withoutDelay, ''), pace: 'immediate' };
  return { words };
}

export function validCommandPace(
  action: string,
  pace: CommandPace | undefined,
) {
  switch (pace) {
    case undefined:
      return true;
    case 'immediate':
      return action === 'takeoff';
    case 'minimumDelay':
      return action === 'lineup' || action === 'takeoff';
    case 'keepSpeedUp':
      return action === 'continue' || action === 'land';
    case 'expedite':
      return action === 'crossInactive';
    default:
      return false;
  }
}

export function paceReadbackKey(action: string, pace?: CommandPace) {
  if (pace === 'immediate') return 'immediateTakeoff';
  if (pace === 'minimumDelay')
    return action === 'lineup' ? 'minimumDelayLineup' : 'minimumDelayTakeoff';
  if (pace === 'keepSpeedUp')
    return action === 'land' ? 'keepSpeedLand' : 'keepSpeedContinue';
  return action;
}

export const pacedReadbacks: Record<string, Omit<PilotPhrase, 'source'>> = {
  immediateTakeoff: {
    category: 'normal',
    template: (c, r) =>
      'Runway ' + r + ', cleared for immediate takeoff, ' + c + '.',
  },
  minimumDelayTakeoff: {
    category: 'normal',
    template: (c, r) =>
      'Runway ' +
      r +
      ', cleared for takeoff, minimum delay on the runway, ' +
      c +
      '.',
  },
  minimumDelayLineup: {
    category: 'normal',
    template: (c, r) =>
      'Runway ' +
      r +
      ', line up and wait, minimum delay on the runway, ' +
      c +
      '.',
  },
  keepSpeedLand: {
    category: 'normal',
    template: (c, r) =>
      'Cleared to land runway ' + r + ', keeping our speed up, ' + c + '.',
  },
  keepSpeedContinue: {
    category: 'normal',
    template: (c) => 'Continuing approach, keeping our speed up, ' + c + '.',
  },
  expediteCrossing: {
    category: 'normal',
    template: (c, r) =>
      'Expediting the crossing of runway ' + r + ', ' + c + '.',
  },
  expediteVacating: {
    category: 'normal',
    template: (c) => paceReadbacks.expediteVacating + ', ' + c + '.',
  },
  minimumRunwayDelay: {
    category: 'normal',
    template: (c) => paceReadbacks.minimumRunwayDelay + ', ' + c + '.',
  },
  keepSpeedUp: {
    category: 'normal',
    template: (c) => paceReadbacks.keepSpeedUp + ', ' + c + '.',
  },
};

export function canUsePacedReadback(
  key: string,
  mission: RadioMission,
  id: string,
  assigned: string,
  runway: string,
) {
  const arrival = mission.fleet[id].arrival;
  if (key === 'expediteCrossing')
    return arrival
      ? isArrivalCrossing(mission, assigned, runway)
      : isDepartureCrossing(mission, id, runway);
  if (assigned !== runway) return false;
  if (key === 'keepSpeedUp' || key === 'minimumRunwayDelay') return true;
  return arrival
    ? ['keepSpeedLand', 'keepSpeedContinue', 'expediteVacating'].includes(key)
    : [
        'immediateTakeoff',
        'minimumDelayLineup',
        'minimumDelayTakeoff',
      ].includes(key);
}
