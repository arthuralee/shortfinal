import { groundRoutePattern } from '../radio/phraseology/ground-radio.ts';
import type {
  Aircraft,
  CommandOption,
  ParsedClearance,
  Shift,
  ShiftEvent,
} from '../simulation/types.ts';
import { pendingFor } from '../simulation/commands/amendments.ts';
import { groundAddress } from '../simulation/ground-radio.ts';
import type { createTower } from '../simulation/tower.ts';

export function createTaxiApprovals(
  tower: ReturnType<typeof createTower>,
  state: Shift,
  waitForReadback?: () => boolean,
) {
  const heard = new WeakMap<ShiftEvent, number>();
  function current(p: Aircraft) {
    const event = state.events.findLast(
      (e) => e.id === p.id && e.radio === 'groundBlockedTaxi' && !e.repeated,
    );
    if (!event || !tower.currentReport(state, event) || pendingFor(state, p.id))
      return false;
    const time =
      heard.get(event) ?? (waitForReadback?.() ? undefined : event.t);
    return time !== undefined && state.t <= time + 30;
  }
  return {
    finish(event: ShiftEvent, delivered: boolean) {
      if (!event.repeated && !heard.has(event))
        heard.set(event, delivered ? state.t : -Infinity);
    },
    answer(text: string) {
      if (!/\b(?:approved|as requested)\b/i.test(text) || /[?？/／]/.test(text))
        return;
      const address = groundAddress(text, state.planes, tower.mission);
      if ('error' in address) return;
      const { p, rest } = address;
      return approveBlockedTaxi(
        rest,
        p,
        current(p) ? tower.actionOptions(p, state) : [],
      );
    },
  };
}

function approveBlockedTaxi(
  instruction: string,
  p: Aircraft,
  options: CommandOption[],
): ParsedClearance | undefined {
  const approval =
    /^(?:via (.+) approved|approved|(?:proceed|taxi|continue) as requested)$/.exec(
      instruction,
    );
  if (!approval) return;
  const destination = p.blockedTaxi?.alternative;
  const via = p.blockedTaxi?.via;
  if (
    !destination ||
    !via ||
    (approval[1] &&
      !new RegExp('^' + groundRoutePattern(via) + '$').test(approval[1])) ||
    !options.some(
      (o) =>
        'action' in o &&
        o.action === 'reviseTaxi' &&
        o.destination === destination,
    )
  )
    return { id: p.id, error: 'Say again the full Ground instruction.' };
  return { id: p.id, action: 'reviseTaxi', destination };
}
