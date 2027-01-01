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
    default:
      return routine.has(cue.radio ?? cue.action ?? '') ? 'routine' : 'normal';
  }
}

const routine = new Set([
  'visual',
  'departureCheckIn',
  'departureCrossingCheckIn',
  'checksComplete',
  'readyAgain',
  'requestDeparture',
  'requestCrossing',
  'crossingReminder',
  'requestGround',
  'groundWeights',
  'groundTaxiRequest',
  'groundCrossingRequest',
  'groundTowerRequest',
]);
