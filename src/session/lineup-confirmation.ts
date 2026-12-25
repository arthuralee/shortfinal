import {
  normalizeTowerAddress,
  pilotClarification,
} from '../radio/phraseology/tower-clearance.ts';
import { pendingFor } from '../simulation/commands/amendments.ts';
import type { createTower } from '../simulation/tower.ts';
import type {
  ParsedClearance,
  Shift,
  ShiftEvent,
} from '../simulation/types.ts';
import { radioContext } from './interpretation.ts';

const confirmationSeconds = 20;

// This exchange belongs to the live Tower seat. Replay only needs the
// complete command that was accepted, never a pending question.
export function createLineupConfirmation(
  tower: ReturnType<typeof createTower>,
  state: Shift,
) {
  const { city, code } = tower.mission.airport;
  const clarification = (text: string) =>
    pilotClarification(
      normalizeTowerAddress(text, state.planes, [city, code]),
      state.planes,
    );
  function question(event: ShiftEvent, text: string, wait: boolean) {
    if (!event.id || !event.rwy || event.radio !== 'confirmLineup') return;
    const { id, rwy } = event;
    const plane = state.planes[id];
    const context = radioContext(plane);
    const explicit =
      clarification(text)?.runway === rwy && !/[?？/／]/.test(text);
    let delivered = !wait;
    let expires = state.t + confirmationSeconds;
    const current = () =>
      state.t <= expires &&
      state.planes[id] === plane &&
      plane.controller === 'tower' &&
      plane.phase === 'holding' &&
      !plane.arrival &&
      plane.rwy === rwy &&
      !pendingFor(state, id) &&
      radioContext(plane) === context;
    return {
      event,
      current,
      heard() {
        if (delivered || !current()) return;
        delivered = true;
        expires = state.t + confirmationSeconds;
      },
      answer(reply: string): ParsedClearance | undefined {
        if (!explicit || !delivered || !current() || /[?？/／]/.test(reply))
          return;
        const answer = clarification(reply);
        if (!answer?.affirmative || answer.id !== id) return;
        return { id, action: 'lineup', runway: rwy };
      },
    };
  }
  let pending: ReturnType<typeof question>;
  return {
    clear() {
      pending = undefined;
    },
    remember(event: ShiftEvent, text: string, wait: boolean) {
      pending = question(event, text, wait);
    },
    answer: (text: string) => pending?.answer(text),
    current: (event: ShiftEvent) =>
      pending?.event === event && pending.current(),
    finish(event: ShiftEvent, delivered: boolean) {
      if (pending?.event !== event) return;
      if (delivered) pending.heard();
      else pending = undefined;
    },
  };
}
