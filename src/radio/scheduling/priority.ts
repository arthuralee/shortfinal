import type { RadioCue, RadioPriority } from '../types.ts';

export function radioPriority(cue: RadioCue): RadioPriority {
  switch (cue.radio ?? cue.action) {
    case 'missedExit':
    case 'runwayTraffic':
    case 'around':
    case 'cancelTakeoff':
    case 'goAround':
    case 'unablePlan':
    case 'unableExit':
      return 'urgent';
    case 'visual':
    case 'departureCheckIn':
    case 'departureCrossingCheckIn':
    case 'readyAgain':
    case 'requestDeparture':
    case 'requestCrossing':
    case 'crossingReminder':
    case 'requestGround':
    case 'groundTaxiRequest':
    case 'groundCrossingRequest':
    case 'groundTowerRequest':
      return 'routine';
    default:
      return 'normal';
  }
}
