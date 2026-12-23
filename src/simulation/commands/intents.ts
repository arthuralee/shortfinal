import type { SurfaceAction } from '../types.ts';

export function isSurfaceAction(step: unknown): step is SurfaceAction {
  if (!step || typeof step !== 'object' || !('action' in step)) return false;
  const fields = Object.keys(step).length;
  if (step.action === 'exit')
    return (
      fields === 2 &&
      'exit' in step &&
      typeof step.exit === 'string' &&
      step.exit.length > 0
    );
  if (step.action === 'cross' || step.action === 'hold')
    return fields === 2 && 'runway' in step && typeof step.runway === 'string';
  return step.action === 'handoffGround' && fields === 1;
}
