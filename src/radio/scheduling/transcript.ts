import type { ShiftEvent } from '../../simulation/types.ts';

// Reserve in simulator order. Empty text exports as [Reply pending] until delivery.
export function createTranscript(
  present: (event: ShiftEvent, fallback: boolean) => void,
) {
  const entries: ShiftEvent[] = [];
  function reserve(event: ShiftEvent) {
    const entry = { ...event, text: '' };
    entries.push(entry);
    let pending = true;
    function deliver(fallback = false, reply?: string) {
      if (!pending) return;
      pending = false;
      entry.text = reply || event.text;
      if (!entry.text) {
        entry.kind = 'radio-error';
        entry.radio = undefined;
        entry.text = 'No pilot reply received.';
      }
      present(entry, fallback);
    }
    return Object.assign(deliver, {
      cancel() {
        if (!pending) return;
        pending = false;
        entries.splice(entries.indexOf(entry), 1);
      },
    });
  }
  return { entries, reserve, log: (event: ShiftEvent) => reserve(event)() };
}
