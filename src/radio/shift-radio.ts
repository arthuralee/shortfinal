import type { ShiftEvent } from '../game/types.ts';
import type { RadioCue } from './types.ts';

export type RadioMode = 'full' | 'pilot' | 'text';

export function radioPriority(cue: RadioCue) {
  switch (cue.radio ?? cue.action) {
    case 'around':
    case 'goAround':
    case 'unableExit':
      return 'urgent';
    case 'visual':
    case 'departureCheckIn':
    case 'ground':
    case 'departure':
    case 'missedDeparture':
    case 'handoffGround':
    case 'handoff':
      return 'routine';
    default:
      return 'normal';
  }
}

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
    return (fallback = false, reply?: string) => {
      if (delivered) return;
      delivered = true;
      if (reply) entry.text = reply;
      if (!entry.text) {
        entry.kind = 'radio-error';
        entry.radio = undefined;
        entry.text = 'No pilot reply received.';
      }
      present(entry, fallback);
    };
  }
  return { entries, reserve, log: (event: ShiftEvent) => reserve(event)() };
}

export function createRadioStats(now = performance.now()) {
  const counters = new Map<string, number>();
  const timings: number[] = [];
  let resumed: number | null = now;
  let activeMs = 0;
  const count = (name: string) => counters.get(name) ?? 0;
  return {
    add(name: string, value = 1) {
      if (Number.isFinite(value) && value >= 0)
        counters.set(name, count(name) + value);
    },
    timing(ms: number) {
      if (Number.isFinite(ms) && ms >= 0) timings.push(ms);
    },
    pause(paused: boolean, time = performance.now()) {
      if (paused && resumed !== null) {
        activeMs += time - resumed;
        resumed = null;
      } else if (!paused && resumed === null) resumed = time;
    },
    summary(commands: number, time = performance.now()) {
      const hours =
        (activeMs + (resumed === null ? 0 : time - resumed)) / 3_600_000;
      const sorted = [...timings].sort((a, b) => a - b);
      const percentile = (p: number) =>
        sorted[Math.ceil(p * sorted.length) - 1];
      const attempts =
        count('synthesis') + count('dialogue') + count('transcription');
      const missing = Math.max(
        0,
        count('radio_request') - count('radio_response'),
      );
      const estimate =
        missing || count('unpricedAttempts') ? null : count('estimatedUsd');
      return {
        commands,
        hours,
        attempts,
        missing,
        count,
        estimate,
        hourly: hours && estimate !== null ? estimate / hours : null,
        samples: sorted.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
      };
    },
  };
}
