import type { SurfaceAction } from '../types.ts';

export function isSurfaceAction(step: unknown): step is SurfaceAction {
  if (!step || typeof step !== 'object' || !('action' in step)) return false;
  const fields = Object.keys(step).length;
  const validExpedite =
    fields === 2 ||
    (fields === 3 && 'expedite' in step && step.expedite === true);
  if (step.action === 'exit')
    return (
      validExpedite &&
      'exit' in step &&
      typeof step.exit === 'string' &&
      step.exit.length > 0
    );
  if (step.action === 'cross' || step.action === 'hold')
    return (
      (step.action === 'hold' ? fields === 2 : validExpedite) &&
      'runway' in step &&
      typeof step.runway === 'string'
    );
  return step.action === 'handoffGround' && fields === 1;
}
