import type { Aircraft } from '../types.ts';
import { RUNWAY_CLEAR_HEIGHT } from '../runway-operations/occupancy.ts';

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
  return (
    {
      final: p.clear === 'land' ? ['around'] : ['land', 'continue', 'around'],
      holding: ['lineup', 'takeoff', 'hold'],
      lined: ['takeoff'],
      rolling: p.arrival ? ['exit'] : [],
      vacated: p.nextCrossingRunway
        ? ['handoffGround', 'cross', 'hold']
        : ['handoffGround'],
      holdingCross: ['cross', 'hold', 'handoffGround'],
      airborne: p.arrival ? [] : ['handoff'],
      goaround:
        p.arrival && p.motion.y >= RUNWAY_CLEAR_HEIGHT ? ['handoff'] : [],
    }[p.phase] || []
  );
}
