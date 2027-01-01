import {
  formatRadioPerformance,
  type RadioStyle,
} from './radio-performance.ts';
import type { PilotMessage } from './pilot-radio.ts';

const styles: Record<string, RadioStyle> = {
  groundTaxiRequest: 'checkIn',
  groundWaiting: 'checkIn',
  groundWeights: 'checkIn',
  waitingWeights: 'unable',
  groundBlockedTaxi: 'clarification',
  groundCrossingRequest: 'checkIn',
  groundTowerRequest: 'checkIn',
  visual: 'checkIn',
  departureCheckIn: 'checkIn',
  confirmLand: 'clarification',
  confirmParallel: 'clarification',
  callCutOff: 'clarification',
  repeatTaxi: 'clarification',
  repeatTransfer: 'clarification',
  needTime: 'unable',
  unableImmediate: 'unable',
  unableImmediateChecks: 'unable',
  checksComplete: 'checkIn',
  readyAgain: 'checkIn',
  requestDeparture: 'clarification',
  requestGround: 'clarification',
  requestCrossing: 'checkIn',
  departureCrossingCheckIn: 'checkIn',
  crossingReminder: 'clarification',
  runwayTraffic: 'clarification',
  missedExit: 'unable',
  goAround: 'goAround',
  again: 'clarification',
  goAhead: 'clarification',
  verifyRunway: 'clarification',
  verifyTaxiRoute: 'clarification',
  confirmLineup: 'clarification',
  alreadyLined: 'clarification',
  unableExit: 'unable',
  unablePlan: 'unable',
};

export function pilotDelivery(
  event: PilotMessage,
  callsign: string,
  voiceIndex: number,
) {
  return {
    ...event,
    ...formatRadioPerformance(event.text, styles[event.radio] ?? 'readback'),
    readbackContext: {
      callsign,
      ...(event.departureEntry ? { departureEntry: event.departureEntry } : {}),
    },
    voiceIndex,
  };
}
