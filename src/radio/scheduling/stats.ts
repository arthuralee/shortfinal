import type {
  RadioTerminal,
  ReadbackTiming,
  TranscriptionUpdate,
} from '../types.ts';

export interface RadioDeliveryRecord {
  at: number;
  id?: string;
  frequency?: string;
  kind: string;
  state: 'generating' | 'text' | RadioTerminal;
  reason?: string;
  heard: boolean;
  retries?: number;
  timing?: ReadbackTiming;
}

export interface RadioTurn {
  at: number;
  capture: 'started' | 'failed' | 'final';
  captureReason?: string;
  heldMs?: number;
  liveAudioMs?: number;
  initialQuietMs?: number;
  liveQuiet?: boolean;
  transport?: 'live' | 'upload';
  liveFallback?: string;
  partial?: boolean;
  keyUpToFinalMs?: number;
  releaseToRequestMs?: number;
  requestToFirstTextMs?: number;
  requestToFinalMs?: number;
  transcript?: string;
  proposal?: string;
  outcome?: string;
  reason?: string;
  id?: string;
  deliveries: RadioDeliveryRecord[];
}

function recordTranscription(
  turn: RadioTurn,
  update: Exclude<TranscriptionUpdate, { state: 'started' }>,
) {
  const { reason, partial, state, transport, liveFallback, timing } = update;
  turn.capture = state;
  turn.captureReason = reason;
  turn.transport = transport;
  turn.liveFallback = liveFallback;
  turn.partial = partial;
  if (timing) {
    const { releasedAt, uploadAt, firstTextAt, finalAt } = timing;
    turn.keyUpToFinalMs = finalAt - releasedAt;
    turn.releaseToRequestMs = uploadAt - releasedAt;
    turn.requestToFinalMs = finalAt - uploadAt;
    if (firstTextAt !== null)
      turn.requestToFirstTextMs = firstTextAt - uploadAt;
  }
}

export function createRadioStats(now = performance.now()) {
  const counters = new Map<string, number>();
  const timings: number[] = [];
  const turns: RadioTurn[] = [];
  const deliveries: RadioDeliveryRecord[] = [];
  const delayed = new WeakMap<object, RadioTurn>();
  let capturing: RadioTurn | undefined;
  let applying: RadioTurn | undefined;
  let resumed: number | null = now;
  let activeMs = 0;
  const count = (name: string) => counters.get(name) ?? 0;
  return {
    transcription(update: TranscriptionUpdate, at: number) {
      if (update.state === 'started') {
        capturing = { at, capture: 'started', deliveries: [] };
        turns.push(capturing);
      } else if (capturing) {
        recordTranscription(capturing, update);
        if (update.state === 'failed') capturing = undefined;
      }
    },
    takeTurn(transcript?: string) {
      if (capturing && transcript) capturing.transcript = transcript;
      const turn = capturing;
      capturing = undefined;
      return turn;
    },
    duringTurn(turn: RadioTurn | undefined, apply: () => void) {
      const previous = applying;
      applying = turn;
      try {
        apply();
      } finally {
        applying = previous;
      }
    },
    voiceOutcome(
      result: {
        id?: string;
        sequence?: number;
        onTransfer?: (
          listener: (
            outcome: { id?: string; sequence?: number; error?: string },
            reply?: object,
          ) => void,
        ) => void;
        dialogue?: object;
        error?: string;
      },
      proposal?: string,
    ) {
      if (!applying) return;
      applying.id = result.id ?? applying.id;
      applying.reason = result.error;
      applying.proposal = proposal;
      if (result.onTransfer) {
        const turn = applying;
        turn.outcome = 'awaiting_transfer';
        result.onTransfer((outcome, event) => {
          if (event) delayed.set(event, turn);
          this.duringTurn(turn, () => this.voiceOutcome(outcome));
        });
        return;
      }
      applying.outcome =
        proposal !== undefined
          ? result.sequence
            ? 'proposal_accepted'
            : 'proposal_rejected'
          : result.sequence
            ? 'direct_accepted'
            : result.dialogue
              ? 'dialogue_requested'
              : result.error
                ? 'direct_rejected'
                : 'local_reply';
    },
    delivery(
      e: Omit<RadioDeliveryRecord, 'state' | 'heard'>,
      associate: boolean,
      event?: object,
    ) {
      const turn = associate
        ? (applying ?? (event && delayed.get(event)))
        : undefined;
      const record: RadioDeliveryRecord = {
        ...e,
        state: 'generating',
        heard: false,
      };
      (turn?.deliveries ?? deliveries).push(record);
      return {
        record,
        turn,
        onRetry(attempt: number) {
          record.retries = attempt;
        },
      };
    },
    export() {
      const { p50, p95, samples } = this.summary(0);
      return {
        metrics: Object.fromEntries(counters),
        keyUpToPlaybackMs: { samples, p50: p50 ?? null, p95: p95 ?? null },
        turns,
        deliveryIssues: deliveries.filter(
          ({ state, retries }) =>
            retries || (state !== 'completed' && state !== 'text'),
        ),
      };
    },
    add(name: string, value = 1) {
      if (!Number.isFinite(value) || value < 0) return;
      counters.set(name, count(name) + value);
      if (!capturing) return;
      if (name === 'capture_held_ms') capturing.heldMs = value;
      if (name === 'capture_live_ms') capturing.liveAudioMs = value;
      if (name === 'capture_initial_quiet_ms') capturing.initialQuietMs = value;
      if (name === 'capture_live_quiet') capturing.liveQuiet = true;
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
