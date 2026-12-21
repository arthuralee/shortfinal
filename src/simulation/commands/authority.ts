import type { Aircraft } from '../types.ts';
import { RUNWAY_CLEAR_HEIGHT } from '../runway-operations/occupancy.ts';

// Recognize a departure still on Ground so the player gets a useful refusal.
// After transfer only an outstanding runway crossing can bring a flight back.
export function towerCanAddress(
  p: Pick<
    Aircraft,
    'phase' | 'controller' | 'groundHandoff' | 'nextCrossingRunway'
  >,
) {
  return (
    p.phase !== 'parked' &&
    p.phase !== 'departed' &&
    p.controller !== 'departure' &&
    (!p.groundHandoff || !!p.nextCrossingRunway)
  );
}

export function commandAuthorityError(p: Aircraft, action: string) {
  if (p.controller !== 'ground') return;
  if (
    p.phase === 'holdingCross' &&
    p.crossingRequest &&
    ['cross', 'hold'].includes(action)
  )
    return;
  if (action === 'handoffGround' && p.groundHandoff)
    return 'Already on ground frequency.';
  return 'Aircraft is still with Ground.';
}
export function candidateActions(p: Aircraft): string[] {
  if (!p) return [];
  if (p.controller === 'ground')
    return ['cross', 'hold'].filter(
      (action) => !commandAuthorityError(p, action),
    );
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
