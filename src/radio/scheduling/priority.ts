import type { RadioCue, RadioPriority } from '../types.ts';

export function radioPriority(cue: RadioCue): RadioPriority {
  switch (cue.radio ?? cue.action) {
    case 'around':
    case 'goAround':
    case 'unableExit':
      return 'urgent';
    case 'visual':
    case 'departureCheckIn':
    case 'ground':
    case 'departure':
    case 'missedDeparture':
    case 'handoffGround':
    case 'handoff':
      return 'routine';
    default:
      return 'normal';
  }
}
