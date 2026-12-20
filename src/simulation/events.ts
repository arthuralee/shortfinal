import type { Shift } from './types.ts';

export function appendShiftEvent(
  s: Shift,
  kind: string,
  text: string,
  id?: string,
) {
  if (kind === 'request' || kind === 'clearance')
    throw new Error('Use an authorized radio cue for requests and clearances');
  s.events.push({ kind, text, t: s.t, id });
}
