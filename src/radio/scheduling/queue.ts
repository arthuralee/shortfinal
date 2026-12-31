import {
  canRepeat,
  createFrequency,
  expiresWaiting,
  initiatesCall,
  isCheckIn,
  pilotCall,
  superseded,
  waitingDeadline,
} from './frequency.ts';
import type { createRadioPlayback } from '../playback/audio.ts';
import { canPlayPcm } from '../playback/pcm.ts';
import type {
  RadioCue,
  RadioDeliveryOptions,
  RadioTerminal,
  TowerRadioCallbacks,
  TransmissionTiming,
} from '../types.ts';
import {
  createReadbacks,
  readbackKey,
  type ReadbackWork,
} from './readbacks.ts';

import {
  redundantClarifications,
  retryClearance,
  type QueuedReadback,
  type Prediction,
} from './pending-replies.ts';

type Timer = ReturnType<typeof setTimeout> | number;

interface QueueOptions {
  api: string;
  playback: ReturnType<typeof createRadioPlayback>;
  enabled(): boolean;
  capturing(): boolean;
  unavailable(): string | undefined;
  exhaustBudget(): void;
  onMetric?: TowerRadioCallbacks['onMetric'];
  onVoiceSource?: TowerRadioCallbacks['onVoiceSource'];
  onTiming?: TowerRadioCallbacks['onTiming'];
}

const maxWaiting = 8;

export function createRadioQueue({
  api,
  playback,
  enabled,
  capturing,
  unavailable,
  exhaustBudget,
  onMetric,
  onVoiceSource,
  onTiming,
}: QueueOptions) {
  const frequency = createFrequency();
  let listenTimer: Timer = 0;
  const speechQueue: QueuedReadback[] = [];
  let transmitting: QueuedReadback | undefined;
  let keyed = false;
  let prepared: Prediction | null = null;
  let streaming: { work: ReadbackWork; update(): void } | null = null;
  let applyingFinal = false;
  let completing: TransmissionTiming | null = null;
  let queueTimer: Timer = 0;
  let speed = 1;
  const readbacks = createReadbacks({
    api,
    onMetric,
    onProgress(work) {
      if (streaming?.work === work) streaming.update();
      else playNext();
    },
    onComplete(work, cue, result) {
      if (result.failure === 'radio_budget_exhausted') {
        exhaustBudget();
        return;
      }
      if (cue.dialogue && result.instruction) {
        resolveInstruction(work, result.instruction, result.advisories);
        playNext();
        return;
      }
      if (result.replyText) discardClarifications();
      const textOnly = cue.dialogue?.textOnly;
      const responseFailure =
        result.failure ??
        ((textOnly ? !result.replyText : !result.pcm && !result.wav?.byteLength)
          ? cue.dialogue && !result.replyText
            ? 'missing_dialogue_reply'
            : 'playback_failed'
          : undefined);
      const calls = speechQueue.filter((call) => call.work === work);
      for (const call of calls) {
        if (
          responseFailure &&
          retryClearance(call, responseFailure, readbacks.release)
        )
          continue;
        if (responseFailure) finish(call, 'unavailable', responseFailure);
        else if (textOnly) finish(call, 'completed');
      }
      if (streaming?.work === work) {
        if (responseFailure) playback.stop(responseFailure);
        else streaming.update();
      } else if (calls.some((call) => call.terminal) && responseFailure)
        onVoiceSource?.('unavailable', responseFailure);
      if (prepared?.work === work) decodePrediction(prepared);
      playNext();
    },
  });

  function resolveInstruction(
    work: ReadbackWork,
    instruction: string,
    advisories?: string[],
  ) {
    expireWaiting();
    const call = speechQueue.find((pending) => pending.work === work);
    if (!call) return;
    // Retire the dialogue before the host can enqueue an actual pilot readback.
    finish(call, 'completed', 'instruction');
    const apply = () => call.onInstruction?.(instruction, advisories);
    if (call.timing) finishTranscript(call.timing, apply);
    else apply();
  }

  function finishTranscript(timing: TransmissionTiming, apply: () => void) {
    applyingFinal = true;
    completing = timing;
    try {
      apply();
    } finally {
      completing = null;
      discardPrepared();
      applyingFinal = false;
      playNext();
    }
  }

  function discardPrepared() {
    if (!prepared) return;
    readbacks.release(prepared.work);
    prepared = null;
    onMetric?.('prediction_discarded');
  }
  function finish(call: QueuedReadback, state: RadioTerminal, reason?: string) {
    if (call.terminal) return;
    call.terminal = state;
    const index = speechQueue.indexOf(call);
    if (index !== -1) speechQueue.splice(index, 1);
    const replyText = call.work?.result?.replyText;
    readbacks.release(call.work);
    call.work = undefined;
    if (state === 'expired' || state === 'dropped' || state === 'interrupted')
      onMetric?.('radio_' + state);
    if (state !== 'dropped' && replyText && !call.heard)
      call.onSpeech?.(false, replyText);
    call.onState?.(state, reason);
  }
  function clearWaiting(state: RadioTerminal, reason: string) {
    clearTimeout(queueTimer);
    clearTimeout(listenTimer);
    frequency.reset();
    for (const call of speechQueue.splice(0)) finish(call, state, reason);
  }

  function silence(reason = 'silenced') {
    keyed = false;
    discardPrepared();
    clearWaiting('interrupted', reason);
    playback.silence(reason);
  }

  function stopForBudget() {
    discardPrepared();
    clearWaiting('unavailable', 'radio_budget_exhausted');
    playback.stop('radio_budget_exhausted');
  }

  function expireWaiting() {
    clearTimeout(queueTimer);
    if (keyed && (capturing() || applyingFinal)) return;
    const now = Date.now();
    if (keyed) {
      keyed = false;
      frequency.release();
      for (const call of speechQueue) {
        if (!call.recoverCheckIn) call.queuedAt = now;
      }
    }
    for (const call of [...speechQueue]) {
      if (call.current && !call.current())
        finish(call, 'dropped', 'stale_report');
      else if (expiresWaiting(call, now, speed))
        finish(call, 'expired', 'queue_timeout');
    }
    if (speechQueue.length)
      queueTimer = setTimeout(
        playNext,
        Math.min(...speechQueue.map((call) => waitingDeadline(call, speed))) -
          now,
      );
  }
  function setSpeed(n: number) {
    speed = Number.isFinite(n) ? Math.max(1, n) : 1;
    playNext();
  }
  function takeFrequency() {
    discardPrepared();
    clearTimeout(listenTimer);
    keyed = true;
    clearTimeout(queueTimer);
    for (const call of [...speechQueue]) {
      if (!canRepeat(call)) finish(call, 'interrupted', 'push_to_talk');
    }
    frequency.reset();
    const active = transmitting;
    if (active?.onFrequency?.() === false) return;
    playback.silence('push_to_talk');
    if (active && pilotCall(active.cue)) {
      onMetric?.('radio_overlap');
      playback.overlap();
    }
  }

  function say(
    cue: RadioCue,
    onSpeech?: QueuedReadback['onSpeech'],
    options: RadioDeliveryOptions = {},
  ) {
    const key = readbackKey(cue);
    const timing = options.measure ? (completing ?? undefined) : undefined;
    if (timing) completing = null;
    const call: QueuedReadback = {
      ...options,
      cue,
      key,
      onSpeech,
      timing,
      priority: options.priority ?? 'normal',
      queuedAt: Date.now(),
      recoverCheckIn:
        options.priority === 'routine' && !!options.current && isCheckIn(cue),
    };
    const reason = unavailable();
    if (reason) {
      finish(call, 'unavailable', reason);
      if (reason !== 'radio_budget_exhausted')
        onVoiceSource?.('unavailable', reason);
      return false;
    }
    if (
      applyingFinal &&
      key &&
      prepared?.key === key &&
      prepared.work &&
      !prepared.work.result?.failure
    ) {
      call.work = prepared.work;
      call.decoded = prepared.decoded;
      call.prediction = {
        startedAt: prepared.startedAt,
        matchedAt: performance.now(),
      };
      prepared = null;
      onMetric?.('prediction_used');
    }
    for (const pending of [...speechQueue]) {
      const reason = superseded(pending.cue, cue);
      if (reason) finish(pending, 'dropped', reason);
    }
    speechQueue.push(call);
    call.onState?.('generating');
    expireWaiting();
    discardClarifications();
    trimQueue();
    playNext();
    return true;
  }

  function trimQueue() {
    if (speechQueue.length > maxWaiting) {
      const last = frequency.order(speechQueue).at(-1);
      if (last) finish(last, 'dropped', 'queue_full');
    }
  }

  function decodePrediction(prediction: Prediction) {
    const context = playback.context;
    const wav = prediction.work?.result?.wav;
    if (wav && context?.state === 'running')
      prediction.decoded = playback.decode(context, wav);
  }

  function predict(cue: RadioCue, speculative: boolean) {
    const key = readbackKey(cue);
    if (!key) return false;
    const reusable = readbacks.hasReusable(key);
    if (!reusable && (!speculative || !readbacks.canRequest())) return false;
    const startedAt = performance.now();
    onMetric?.('prediction_attempt');
    if (!reusable) onMetric?.('prediction_paid');
    const work = readbacks.acquire(cue, key, speculative);
    if (!work) return false;
    prepared = { key, startedAt, work };
    decodePrediction(prepared);
    return true;
  }

  function prepare(ready: QueuedReadback[]) {
    for (const call of ready.slice(0, playback.playing ? 1 : 2)) {
      call.work ??= readbacks.acquire(call.cue, call.key);
      if (initiatesCall(call.cue)) break;
    }
  }
  function discardClarifications() {
    for (const call of redundantClarifications(speechQueue))
      finish(call, 'dropped', 'superseded_clarification');
  }
  function playNext() {
    clearTimeout(listenTimer);
    expireWaiting();
    discardClarifications();
    if (applyingFinal || capturing() || !speechQueue.length || !enabled())
      return;
    const context = playback.context,
      running = context?.state === 'running',
      ordered = frequency.order(speechQueue),
      ready = running
        ? ordered
        : ordered.filter((call) => call.cue.dialogue?.textOnly);
    if (!running && ready.length !== ordered.length) playback.waitingForAudio();
    prepare(ready);
    const call = ready[0];
    if (playback.playing || !running || !call || call.terminal) return;
    const wait = frequency.wait(call, speed);
    if (wait) {
      listenTimer = setTimeout(playNext, wait);
      return;
    }
    const work = call.work;
    if (work?.pcm) {
      if (canPlayPcm(work.pcm)) play(call, context, { work, pcm: work.pcm });
      return;
    }
    playWav(call, context);
  }
  function playWav(call: QueuedReadback, context: AudioContext) {
    const result = call.work?.result;
    if (!result?.wav) return;
    const decoded = call.decoded;
    if (!decoded || decoded.context !== context || decoded.retry)
      call.decoded = playback.decode(context, result.wav);
    else if (decoded.failed) {
      readbacks.invalidate(call.key, result.wav);
      finish(call, 'unavailable', 'playback_failed');
      onVoiceSource?.('unavailable', 'playback_failed');
      playNext();
    } else if (decoded.buffer)
      play(call, context, {
        buffer: decoded.buffer,
        readyAt: decoded.readyAt,
        replyText: result.replyText,
      });
  }
  function play(
    call: QueuedReadback,
    context: AudioContext,
    source:
      | { buffer: AudioBuffer; readyAt?: number; replyText?: string }
      | { work: ReadbackWork; pcm: NonNullable<ReadbackWork['pcm']> },
  ) {
    const replyText = 'buffer' in source ? source.replyText : undefined;
    const onSpeech = (audible: boolean) => {
      if (audible) {
        call.heard = true;
        if (call.timing) {
          const at = performance.now(),
            t = call.timing;
          call.timing = undefined;
          const timing = {
            totalMs: at - t.releasedAt,
            captureMs: t.uploadAt - t.releasedAt,
            transcribeMs: t.finalAt - t.uploadAt,
            firstTextMs:
              t.firstTextAt === null ? null : t.firstTextAt - t.uploadAt,
            postFinalMs: at - t.finalAt,
          };
          call.onTiming?.(timing);
          onTiming?.(timing);
        }
      }
      call.onSpeech?.(audible, audible ? replyText : undefined);
    };

    function complete(reason?: string) {
      if (call.terminal) return;
      transmitting = undefined;
      if (!reason) frequency.release();
      if ('pcm' in source) {
        streaming = null;
        const failure =
          source.work.result?.failure ??
          (reason === 'playback_failed' ? reason : undefined);
        if (failure && retryClearance(call, failure, readbacks.release)) {
          speechQueue.unshift(call);
          trimQueue();
          return;
        }
        if (failure) {
          finish(call, call.heard ? 'interrupted' : 'unavailable', failure);
          onVoiceSource?.('unavailable', failure);
          return;
        }
      }
      if (
        reason === 'push_to_talk' &&
        canRepeat(call) &&
        (call.retries ?? 0) < 2
      ) {
        // Keep this work, including any PCM still downloading. A new playback
        // starts at byte zero without a second log entry or synthesis request.
        call.retries = (call.retries ?? 0) + 1;
        speechQueue.unshift(call);
        trimQueue();
        return;
      }
      finish(call, reason ? 'interrupted' : 'completed', reason);
    }

    try {
      if ('pcm' in source) {
        const update = playback.playPcm(
          call.cue,
          context,
          source.pcm,
          complete,
          onSpeech,
        );
        streaming = { work: source.work, update };
      } else {
        playback.play(
          call.cue,
          context,
          source.buffer,
          complete,
          call.onSpeech || call.timing ? onSpeech : undefined,
        );
      }
    } catch {
      playback.silence('playback_failed');
      finish(call, 'unavailable', 'playback_failed');
      onVoiceSource?.('unavailable', 'playback_failed');
      playNext();
      return;
    }
    transmitting = call;
    if (call.retries) {
      onMetric?.('radio_retry');
      call.onRetry?.(call.retries);
    }
    frequency.start(call.cue);
    speechQueue.splice(speechQueue.indexOf(call), 1);
    const readyAt = 'pcm' in source ? source.work.pcmReadyAt : source.readyAt;
    if (!call.retries && call.prediction && readyAt !== undefined) {
      const { matchedAt, startedAt } = call.prediction;
      const saved = Math.min(matchedAt, readyAt) - startedAt;
      onMetric?.('prediction_saved_ms', Math.max(0, saved));
    }
    onVoiceSource?.('openai');
    if ('pcm' in source) streaming?.update();
    playNext();
  }

  return {
    say,
    takeFrequency,
    setSpeed,
    silence,
    stopForBudget,
    predict,
    discardPrepared,
    finishTranscript,
    playNext,
    disable: (reason: string) => clearWaiting('unavailable', reason),
    needsAudio: () => speechQueue.some((call) => !call.cue.dialogue?.textOnly),
    pending: () => speechQueue.length > 0,
    hasCache: readbacks.hasCache,
    clearCache: readbacks.clearCache,
    resetMetrics: readbacks.resetMetrics,
  };
}
