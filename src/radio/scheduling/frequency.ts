import type { RadioCue, RadioPriority } from '../types.ts';
import { flightSample } from '../../flight-sample.ts';

const towerTransfers = [
  'contactTower',
  'groundContactTower',
  'monitorTower',
  'groundMonitorTower',
];

const taxiResponses = [
  'taxi',
  'groundTaxi',
  'reviseTaxi',
  'groundReviseTaxi',
  'holdTaxi',
  'groundHoldTaxi',
];

const initiators = new Set([
  'visual',
  'departureCheckIn',
  'departureCrossingCheckIn',
  'confirmLand',
  'checksComplete',
  'readyAgain',
  'requestDeparture',
  'runwayTraffic',
  'requestGround',
  'requestCrossing',
  'crossingReminder',
  'groundWeights',
  'groundTaxiRequest',
  'groundWaiting',
  'groundBlockedTaxi',
  'groundCrossingRequest',
  'groundTowerRequest',
]);
export const initiatesCall = (cue: RadioCue) =>
  !cue.repeated && !!cue.radio && initiators.has(cue.radio);

const checkIns = new Set([
  'visual',
  'departureCheckIn',
  'departureCrossingCheckIn',
  'groundTaxiRequest',
  'groundCrossingRequest',
  'groundTowerRequest',
]);
export const isCheckIn = (cue: RadioCue) =>
  !cue.repeated && !!cue.radio && checkIns.has(cue.radio);

export function superseded(pending: RadioCue, next: RadioCue) {
  if (
    next.repeated ||
    pending.id !== next.id ||
    pending.scenario !== next.scenario
  )
    return;
  const key = next.actions?.[0]?.action ?? next.radio ?? next.action;
  const paced: Record<string, string> = {
    immediateTakeoff: 'takeoff',
    minimumDelayTakeoff: 'takeoff',
    minimumDelayLineup: 'lineup',
    keepSpeedLand: 'land',
    keepSpeedContinue: 'continue',
    groundCrossInactiveExpedite: 'groundCrossInactive',
  };
  const instruction = key ? (paced[key] ?? key) : undefined;
  const old = pending.radio ?? pending.action;
  if (!old || !instruction) return;
  if (
    ['goAround', 'around'].includes(instruction) &&
    ['land', 'continue', 'visual', 'confirmLand', 'runwayTraffic'].includes(old)
  )
    return 'superseded_by_go_around';
  const answers: Record<string, string[]> = {
    groundWeights: [
      'waitingWeights',
      'groundTaxiRequest',
      'groundTaxi',
      'groundTaxiAfter',
    ],
    waitingWeights: [
      'groundTaxiRequest',
      'readyTaxi',
      'groundTaxi',
      'groundTaxiAfter',
    ],
    readyTaxi: ['groundTaxi', 'groundTaxiAfter'],
    willReportReady: ['checksComplete', 'needTime', 'lineup', 'takeoff'],
    groundTaxiRequest: ['taxi', 'groundTaxi', 'taxiAfter', 'groundTaxiAfter'],
    groundBlockedTaxi: [
      'taxiAfter',
      'groundTaxiAfter',
      'reviseTaxi',
      'groundReviseTaxi',
      'holdTaxi',
      'groundHoldTaxi',
    ],
    groundCrossingRequest: [
      'crossInactive',
      'groundCrossInactive',
      ...towerTransfers,
    ],
    groundTowerRequest: towerTransfers,
    visual: ['land', 'continue', 'confirmLand'],
    confirmLand: ['land'],
    verifyRunway: [
      'land',
      'lineup',
      'takeoff',
      'goAround',
      'around',
      'continue',
      ...taxiResponses,
    ],
    verifyTaxiRoute: [...taxiResponses, ...towerTransfers],
    confirmLineup: ['lineup', 'takeoff'],
    alreadyLined: ['takeoff'],
    departureCheckIn: [
      'needTime',
      'unableImmediateChecks',
      'checksComplete',
      'hold',
      'cross',
      'crossHold',
      'crossSequence',
      'lineup',
      'takeoff',
      'readyAgain',
    ],
    departureCrossingCheckIn: [
      'cross',
      'crossHold',
      'crossSequence',
      'crossGround',
      'hold',
    ],
    unableImmediateChecks: ['checksComplete', 'lineup', 'takeoff', 'needTime'],
    needTime: ['checksComplete', 'lineup', 'takeoff', 'needTime'],
    checksComplete: ['lineup', 'takeoff', 'readyAgain'],
    readyAgain: ['hold', 'lineup', 'takeoff'],
    requestDeparture: ['handoff', 'departure'],
    requestCrossing: [
      'cross',
      'crossHold',
      'crossGround',
      'hold',
      'crossingReminder',
    ],
    crossingReminder: ['cross', 'crossHold', 'crossGround', 'hold'],
    requestGround: [
      'handoffGround',
      'ground',
      'cross',
      'crossHold',
      'crossGround',
      'hold',
    ],
  };
  if (Object.hasOwn(answers, old) && answers[old].includes(instruction))
    return 'answered';
}

const rank = { urgent: 0, normal: 1, routine: 2 };
type Waiting = {
  cue: RadioCue;
  priority: RadioPriority;
  retries?: number;
  recovering?: boolean;
};
type TimedCall = Waiting & { queuedAt: number; recoverCheckIn: boolean };
const maxQueueAge = 20_000;
const checkInPromotionAge = 5_000;
const maxCheckInAge = 30_000;

export function waitingDeadline(call: TimedCall, speed: number) {
  const normalAge = maxQueueAge / (call.priority === 'routine' ? speed : 1);
  if (!call.recoverCheckIn) return call.queuedAt + normalAge;
  return (
    call.queuedAt +
    (call.recovering ? maxCheckInAge : Math.min(checkInPromotionAge, normalAge))
  );
}

export function expiresWaiting(call: TimedCall, now: number, speed: number) {
  if (now < waitingDeadline(call, speed)) return false;
  if (!call.recoverCheckIn || now >= call.queuedAt + maxCheckInAge) return true;
  // Give the original check-in the next gap while the host still considers it current.
  call.recovering = true;
  return false;
}

export function pilotCall(cue: RadioCue) {
  return cue.station !== 'tower' && cue.station !== 'ground';
}

// Only operational calls that can still be checked against the shift may
// survive a new transmission. A dialogue could contain an old command.
export function canRepeat(call: Waiting & { current?: () => boolean }) {
  return (
    pilotCall(call.cue) &&
    !call.cue.dialogue &&
    (initiatesCall(call.cue) || !!call.current)
  );
}
export function orderFrequency<T extends Waiting>(
  waiting: T[],
  owed?: RadioCue,
) {
  const replies = new Map<
    string,
    { rank: number; index: number; order: number }
  >();
  return waiting
    .map((call, index) => ({
      call,
      index,
      order:
        owed &&
        pilotCall(call.cue) &&
        !initiatesCall(call.cue) &&
        call.cue.id === owed.id &&
        call.cue.scenario === owed.scenario
          ? -1
          : call.recovering
            ? call.retries
              ? waiting.length + index
              : -0.5
            : index,
      rank: call.recovering
        ? rank.normal
        : rank[call.priority] +
          (call.retries && call.priority === 'normal' ? 0.5 : 0),
    }))
    .reverse()
    .map((entry) => {
      const { cue } = entry.call;
      if (initiatesCall(cue)) return entry;
      const aircraft = JSON.stringify([cue.scenario, cue.id]);
      const reply = replies.get(aircraft);
      if (cue.station === 'tower' || cue.station === 'ground') {
        if (reply) {
          // Raise a controller to its urgent reply, and keep ordinary pairs together.
          if (reply.rank < entry.rank) {
            entry.rank = reply.rank;
            entry.order = reply.index;
          } else {
            reply.rank = entry.rank;
            reply.order = entry.index;
          }
        }
        replies.delete(aircraft);
      } else replies.set(aircraft, entry);
      return entry;
    })
    .sort((a, b) => a.rank - b.rank || a.order - b.order || a.index - b.index)
    .map(({ call }) => call);
}

// Retries and unsolicited calls listen for a gap. A fresh reply can start immediately.
export function createFrequency() {
  let idleSince = -Infinity;
  let owed: RadioCue | undefined;
  return {
    order<T extends Waiting>(waiting: T[]) {
      return orderFrequency(waiting, owed);
    },
    start(cue: RadioCue) {
      if (cue.station === 'tower' || cue.station === 'ground') owed = cue;
      else if (
        owed &&
        owed.id === cue.id &&
        owed.scenario === cue.scenario &&
        !initiatesCall(cue)
      )
        owed = undefined;
    },
    release() {
      idleSince = Date.now();
    },
    reset() {
      idleSince = -Infinity;
      owed = undefined;
    },
    wait(call: Waiting, speed: number) {
      if (
        (!initiatesCall(call.cue) && !call.retries) ||
        call.priority === 'urgent'
      )
        return 0;
      const gap = 260 + flightSample(call.cue.id, 'listen') * 270;
      return Math.max(0, Math.ceil(idleSince + gap / speed - Date.now()));
    },
  };
}
