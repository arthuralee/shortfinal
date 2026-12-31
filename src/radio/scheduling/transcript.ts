import type { ShiftEvent } from '../../simulation/types.ts';

// Reserve in simulator order. Export only what was heard or explicitly shown as text.
export function createTranscript(
  present: (event: ShiftEvent, fallback: boolean) => void,
) {
  const entries: ShiftEvent[] = [];
  const pending = new Set<ShiftEvent>();
  function reserve(event: ShiftEvent) {
    const entry = { ...event };
    entries.push(entry);
    pending.add(entry);
    function deliver(fallback = false, reply?: string) {
      if (!pending.delete(entry)) return;
      if (reply) entry.text = reply;
      if (!entry.text) {
        entry.kind = 'radio-error';
        entry.radio = undefined;
        entry.text = 'No pilot reply received.';
      }
      present(entry, fallback);
    }
    return Object.assign(deliver, {
      cancel() {
        if (!pending.delete(entry)) return;
        entries.splice(entries.indexOf(entry), 1);
      },
    });
  }
  return {
    get entries() {
      return entries.filter((entry) => !pending.has(entry));
    },
    reserve,
    log: (event: ShiftEvent) => reserve(event)(),
  };
}
