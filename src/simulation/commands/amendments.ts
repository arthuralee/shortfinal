import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Shift,
} from '../types.ts';
import type { createTowerEvents } from '../tower-events.ts';
import { commandAuthorityError } from './authority.ts';

type Intent = Extract<CommandIntent, { action: string }>;

type Cancellation = Intent & {
  action: 'cancelTakeoff' | 'disregard' | 'disregardGround';
};

export function isCancellation(intent: CommandIntent): intent is Cancellation {
  return (
    'action' in intent &&
    ['cancelTakeoff', 'disregard', 'disregardGround'].includes(intent.action)
  );
}

export function pendingFor(s: Shift, id: string) {
  return s.pendingReadbacks?.find(
    ({ command }) => s.recording.commands[command].id === id,
  );
}

function pendingAction(
  s: Shift,
  pending: NonNullable<ReturnType<typeof pendingFor>>,
) {
  const { intent } = s.recording.commands[pending.command];
  return 'action' in intent ? intent.action : undefined;
}

export function heldTaxiBeforeReadback(s: Shift, p: Aircraft) {
  if (!p.taxiHeld) return;
  const pending = pendingFor(s, p.id);
  return pending && pendingAction(s, pending) === 'taxi'
    ? pending.heldTaxi
    : p.pendingTaxi;
}

export function cancelPending(s: Shift, id: string) {
  if (!s.pendingReadbacks) return;
  s.pendingReadbacks = s.pendingReadbacks.filter(
    ({ command }) => s.recording.commands[command].id !== id,
  );
  if (!s.pendingReadbacks.length) delete s.pendingReadbacks;
}

export function restoreHeldTaxi(
  p: Aircraft,
  heldTaxi: Aircraft['pendingTaxi'],
) {
  if (heldTaxi) p.pendingTaxi = heldTaxi;
  else delete p.pendingTaxi;
}

function canDisregard(p: Aircraft, ground: boolean) {
  return ground
    ? p.manualGround &&
        (p.controller === 'ground' ||
          (p.controller === 'ramp' && p.phase === 'gate'))
    : p.controller === 'tower' ||
        (p.controller === 'ground' && !commandAuthorityError(p, 'cross'));
}

function canCancelTakeoff(p: Aircraft) {
  return !p.arrival && p.controller === 'tower';
}

function canStopTakeoff(p: Aircraft) {
  if (p.phase === 'turning') return true;
  if (p.phase !== 'rolling') return false;
  const { x, y, spd, perf } = p.motion;
  return (
    y === 0 &&
    spd < perf.rotation &&
    x >= perf.length / 2 + spd ** 2 / (2 * perf.brake)
  );
}

export function canCancelActiveTakeoff(p: Aircraft) {
  return p.clear === 'takeoff' && canCancelTakeoff(p) && canStopTakeoff(p);
}

export function pendingCancellationOptions(s: Shift, p: Aircraft): Intent[] {
  const pending = pendingFor(s, p.id);
  if (!pending) return [];
  const ground = pending.reply.frequency === 'ground';
  const options: Intent[] = [];
  if (canDisregard(p, ground))
    options.push({ action: ground ? 'disregardGround' : 'disregard' });
  if (
    pendingAction(s, pending) === 'takeoff' &&
    p.clear !== 'takeoff' &&
    canCancelTakeoff(p)
  )
    options.push({ action: 'cancelTakeoff', runway: p.rwy });
  return options;
}

function takeoffCancellationError(
  s: Shift,
  p: Aircraft,
  runway: string | undefined,
) {
  if (runway && runway !== p.rwy)
    return p.callsign + ' is assigned runway ' + p.rwy + '.';
  const pending = pendingFor(s, p.id);
  if (
    !canCancelTakeoff(p) ||
    (p.clear !== 'takeoff' &&
      (!pending || pendingAction(s, pending) !== 'takeoff'))
  )
    return 'Unable, no takeoff clearance to cancel.';
  if (p.clear === 'takeoff' && !canStopTakeoff(p))
    return 'Unable, too late to stop takeoff.';
}

function stopTakeoff(s: Shift, p: Aircraft) {
  if (p.clear !== 'takeoff') return;
  p.clear = 'lineup';
  p.lineupAt = s.t;
  delete p.thrustAt;
  delete p.departureUrgency;
  if (p.phase === 'rolling' && p.motion.spd === 0) p.phase = 'lined';
}

export function applyCancellation(
  s: Shift,
  p: Aircraft,
  intent: Cancellation,
  {
    groundReadback,
    radioCue,
  }: Pick<ReturnType<typeof createTowerEvents>, 'groundReadback' | 'radioCue'>,
): CommandResult {
  const { action, runway, destination } = intent;
  const pending = pendingFor(s, p.id);
  const ground = action === 'disregardGround';
  if (
    destination !== undefined ||
    (action !== 'cancelTakeoff' && runway !== undefined)
  )
    return { error: 'Say again the cancellation.' };
  if (action === 'cancelTakeoff') {
    const error = takeoffCancellationError(s, p, runway);
    if (error) return { error };
    stopTakeoff(s, p);
  } else if (
    !pending ||
    (pending.reply.frequency === 'ground') !== ground ||
    !canDisregard(p, ground)
  ) {
    return {
      error: 'Unable, no pending clearance to disregard on this frequency.',
    };
  }
  if (pending && pendingAction(s, pending) === 'taxi')
    restoreHeldTaxi(p, pending.heldTaxi);
  cancelPending(s, p.id);
  s.recording.commands.push({
    tick: s.recording.ticks,
    id: p.id,
    intent: structuredClone(intent),
  });
  const reply = ground
    ? groundReadback(s, p, intent)
    : radioCue(s, p, action, 'clearance');
  return { text: reply?.text || 'Clearance canceled.' };
}
