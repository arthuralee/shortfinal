import type { DecodeAttempt } from '../playback/audio.ts';
import type {
  RadioCue,
  RadioDeliveryOptions,
  RadioPriority,
  RadioTerminal,
  TransmissionTiming,
} from '../types.ts';
import { pilotCall } from './frequency.ts';
import type { ReadbackWork } from './readbacks.ts';

interface PreparedReadback {
  work?: ReadbackWork;
  decoded?: DecodeAttempt;
}

export interface Prediction extends PreparedReadback {
  key: string;
  startedAt: number;
}

export interface QueuedReadback extends PreparedReadback, RadioDeliveryOptions {
  cue: RadioCue;
  key: string | null;
  priority: RadioPriority;
  queuedAt: number;
  recoverCheckIn: boolean;
  recovering?: boolean;
  prediction?: { startedAt: number; matchedAt: number };
  onSpeech?: (audible: boolean, replyText?: string) => void;
  timing?: TransmissionTiming;
  terminal?: RadioTerminal;
  heard?: boolean;
  retries?: number;
}

function clarification(call: QueuedReadback) {
  return (
    call.cue.radio === 'again' ||
    call.cue.radio === 'verifyTaxiRoute' ||
    (!!call.cue.dialogue &&
      /\bsay again\b/i.test(call.work?.result?.replyText ?? ''))
  );
}

// If several clarifications accumulated, only the newest is still useful.
// Controller audio is paired with replies and doesn't consume a pilot slot.
export function redundantClarifications(queue: QueuedReadback[]) {
  const pilots = queue.filter((call) => pilotCall(call.cue));
  if (pilots.length < 2) return [];
  const repeats = pilots.filter(clarification);
  return repeats.length === pilots.length ? repeats.slice(0, -1) : repeats;
}
