import type { Aircraft } from '../types.ts';
import { RUNWAY_CLEAR_HEIGHT } from '../runway-operations/occupancy.ts';

// Recognize a departure still on Ground so the player gets a useful refusal.
// After transfer only an outstanding runway crossing can bring a flight back.
export function towerCanAddress(
  p: Pick<
    Aircraft,
    | 'phase'
    | 'controller'
    | 'groundHandoff'
    | 'nextCrossingRunway'
    | 'manualGround'
  >,
) {
  return (
    p.phase !== 'parked' &&
    p.phase !== 'departed' &&
    p.controller !== 'departure' &&
    (!p.manualGround || p.controller === 'tower') &&
    (!p.groundHandoff || !!p.nextCrossingRunway)
  );
}

export function awaitingChecks(p: Aircraft | undefined, action: string) {
  return (
    p?.readyAt !== undefined &&
    p.controller === 'tower' &&
    (action === 'lineup' || action === 'takeoff')
  );
}

export function commandAuthorityError(p: Aircraft, action: string) {
  if (action === 'handoffGround' && p.arrival && p.crossingRequest)
    return (
      'Still holding short of runway ' +
      p.crossingRequest +
      '. Issue the crossing before switching to Ground.'
    );
  if (awaitingChecks(p, action))
    return 'Unable, still completing checks. We will call ready.';
  if (p.controller === 'ramp') return 'Aircraft is with Ramp.';
  if (p.controller !== 'ground') return;
  if (p.manualGround) return 'Aircraft is still with Ground.';
  if (
    p.phase === 'holdingCross' &&
    p.crossingRequest &&
    ['cross', 'hold'].includes(action)
  )
    return;
  if (action === 'handoffGround' && p.groundHandoff)
    return 'Already on ground frequency.';
  if (
    action === 'cross' &&
    p.groundHandoff &&
    p.nextCrossingRunway &&
    (p.phase === 'taxi' || p.phase === 'holdingCross')
  )
    return (
      'Wait for the pilot to return to Tower for runway ' +
      p.nextCrossingRunway +
      '.'
    );
  return 'Aircraft is still with Ground.';
}
export function candidateActions(p: Aircraft): string[] {
  if (!p) return [];
  if (p.controller === 'ground')
    return ['cross', 'hold'].filter(
      (action) => !commandAuthorityError(p, action),
    );
  if (
    p.manualGround &&
    p.phase === 'vacated' &&
    (p.crossedRunway || !p.arrival)
  )
    return ['handoffGround'];
  if (p.holdShortRunway) return ['cross', 'hold'];
  const actions: Partial<Record<Aircraft['phase'], string[]>> = {
    final: p.clear === 'land' ? ['around'] : ['land', 'continue', 'around'],
    holding: ['lineup', 'takeoff', 'hold'],
    lined: ['takeoff'],
    rolling: p.arrival ? ['exit'] : [],
    vacated: p.nextCrossingRunway
      ? ['handoffGround', 'cross', 'hold']
      : ['handoffGround'],
    holdingCross: ['cross', 'hold', 'handoffGround'],
    airborne: p.arrival ? [] : ['handoff'],
    goaround: p.arrival && p.motion.y >= RUNWAY_CLEAR_HEIGHT ? ['handoff'] : [],
  };
  return actions[p.phase] ?? [];
}
