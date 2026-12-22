import type { ShiftEvent } from '../../simulation/types.ts';

// The transcript follows the simulator. The live log follows audible speech,
// or the first definitive indication that the player won't hear the call.
export function createTranscript(
  present: (event: ShiftEvent, fallback: boolean) => void,
) {
  const entries: ShiftEvent[] = [];
  function reserve(event: ShiftEvent) {
    const entry = { ...event };
    entries.push(entry);
    let delivered = false;
    function deliver(fallback = false, reply?: string) {
      if (delivered) return;
      delivered = true;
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
        if (delivered) return;
        delivered = true;
        entries.splice(entries.indexOf(entry), 1);
      },
    });
  }
  return { entries, reserve, log: (event: ShiftEvent) => reserve(event)() };
}
