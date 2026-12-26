import type { createTower } from '../simulation/tower.ts';
import type { Shift } from '../simulation/types.ts';
import { isGroundDispatch } from '../simulation/ground/dispatch.ts';

type Tower = Pick<
  ReturnType<typeof createTower>,
  'available' | 'actionOptions' | 'step'
>;

// A combined controller is responsible for both seats even with just one
// transmitter selected. An unstaffed frequency must not hide a pending action.
export function quietTimeOption(tower: Tower, state: Shift) {
  if (!state.recording.activated || state.finished || state.activeConflict)
    return;
  const mode = state.controlMode ?? 'tower';
  let pending = !!state.continuous || state.queue.length > 0;
  for (const p of Object.values(state.planes)) {
    if (p.phase === 'departed' || p.phase === 'parked') continue;
    pending = true;
    if (
      mode !== 'ground' &&
      !p.willCallReady &&
      tower.available(p).some((action) => action !== 'cancelTakeoff')
    )
      return;
    if (
      mode !== 'tower' &&
      p.controller !== 'tower' &&
      tower.actionOptions(p).some(isGroundDispatch)
    )
      return;
  }
  return pending ? 'next' : 'finish';
}

// Bound work between paints and retain every normal physics and replay tick.
export function advanceQuietTime(
  tower: Tower,
  state: Shift,
  step: number,
  option: 'next' | 'finish',
) {
  for (let i = 0; i < 200; i++) {
    if (quietTimeOption(tower, state) !== option) return false;
    const start = state.events.length + (state.continuous?.offset ?? 0);
    tower.step(state, step);
    for (
      let j = Math.max(0, start - (state.continuous?.offset ?? 0));
      j < state.events.length;
      j++
    ) {
      const event = state.events[j];
      if (
        event.kind === 'alert' ||
        (event.radio &&
          (state.controlMode !== 'ground' || event.frequency === 'ground'))
      )
        return false;
    }
  }
  return quietTimeOption(tower, state) === option;
}
