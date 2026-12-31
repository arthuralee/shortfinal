import { appendShiftEvent } from '../simulation/events.ts';
import type {
  ParsedClearance,
  Shift,
  ShiftEvent,
} from '../simulation/types.ts';
import type { createTower } from '../simulation/tower.ts';

// A final transcript can reach Tower just before automatic Ground transfers
// the pilot. Only a matching crossing request can release this transmission.
const transferSeconds = 1.5;
type Decision = { id?: string; sequence?: number; error?: string };
export type TransferListener = (result: Decision, reply?: ShiftEvent) => void;

export function createCrossingTransfer(
  tower: ReturnType<typeof createTower>,
  state: Shift,
) {
  let waiting: { check: () => void; cancel: () => void } | undefined;

  function offer(
    text: string,
    parsed: ParsedClearance,
    submit: (parsed: ParsedClearance) => Decision,
  ) {
    const first = parsed.actions?.[0];
    if (
      parsed.error ||
      !parsed.id ||
      first?.action !== 'cross' ||
      !first.runway
    )
      return;
    const id = parsed.id;
    const p = state.planes[id];
    const runway = first.runway;
    if (
      !p ||
      p.controller !== 'ground' ||
      p.manualGround ||
      p.crossingRequest ||
      p.coordinatedCrossing !== runway ||
      p.surfacePlan ||
      p.taxiHeld ||
      p.taxiwayHold
    )
      return;
    const expires = state.t + transferSeconds;
    const expected = JSON.stringify(parsed.actions);
    let notify: TransferListener | undefined;
    function cancel() {
      waiting = undefined;
      notify?.({ id, error: 'Crossing transmission superseded.' });
    }
    function reject(error: string) {
      waiting = undefined;
      appendShiftEvent(state, 'advisory', error, id, 'tower');
      notify?.({ id, error });
    }
    function check() {
      if (state.finished || state.planes[id] !== p) return cancel();
      if (p.phase === 'holdingCross' && p.crossingRequest === runway) {
        const current = tower.parse(text, state.planes);
        if (
          current.id !== id ||
          current.error ||
          JSON.stringify(current.actions) !== expected
        )
          return reject('Say again the crossing with the full callsign.');
        waiting = undefined;
        const result = submit(current);
        notify?.(result, state.events.at(-1));
        return;
      }
      if (
        state.t + 1e-8 >= expires ||
        p.coordinatedCrossing !== runway ||
        p.controller !== 'ground'
      )
        reject('Aircraft is still with Ground. Wait for the crossing request.');
    }
    waiting = { check, cancel };
    return {
      id,
      parsed,
      onTransfer(listener: TransferListener) {
        notify = listener;
      },
    };
  }
  return {
    offer,
    check: () => waiting?.check(),
    cancel: () => waiting?.cancel(),
    get pending() {
      return !!waiting;
    },
  };
}
