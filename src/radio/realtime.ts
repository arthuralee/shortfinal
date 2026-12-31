import { preparePcmModule } from './capture/pcm.ts';
import { createMicrophone } from './capture/microphone.ts';
import { createRadioPlayback } from './playback/audio.ts';
import { createRadioQueue } from './scheduling/queue.ts';
import type { RadioCue, TowerRadioCallbacks } from './types.ts';

export { readTowerTranscript } from './capture/transcription.ts';
export { readbackCue, requestReadback } from './scheduling/readback-api.ts';

export function createTowerRadio({
  api = './api/radio',
  onStatus,
  onTranscript,
  onTranscription,
  predictReadback,
  onAvailability,
  onVoiceSource,
  reception,
  onMicState,
  onTiming,
  onMetric,
}: TowerRadioCallbacks) {
  let enabled: boolean | null = null;
  let unavailableReason: 'missing_key' | 'status_unavailable' = 'missing_key';
  let speculative = false;
  let liveTranscription = false;
  let budgetExhausted = false;
  let budgetNotice = false;
  const playback = createRadioPlayback({
    reception,
    needsAudio: () => queue.needsAudio(),
    onReady: () => queue.playNext(),
    onVoiceSource,
  });
  const queue = createRadioQueue({
    api,
    playback,
    enabled: () => !!enabled && !budgetExhausted,
    capturing: () => microphone.active,
    unavailable: () =>
      budgetExhausted
        ? 'radio_budget_exhausted'
        : enabled === false
          ? unavailableReason
          : undefined,
    exhaustBudget,
    onVoiceSource,
    onTiming,
    onMetric,
  });
  const microphone = createMicrophone({
    api,
    enabled: () => !!enabled && !budgetExhausted,
    liveEnabled: () => liveTranscription,
    key: playback.key,
    onCapture(cold) {
      queue.takeFrequency();
      if (cold) queue.clearCache();
    },
    onDiscard: queue.discardPrepared,
    onIdle: queue.playNext,
    onSettled: announceBudget,
    onPartial(text, scenario) {
      if (
        !predictReadback ||
        budgetExhausted ||
        playback.context?.state !== 'running' ||
        (!speculative && !queue.hasCache(scenario))
      )
        return false;
      let cue: RadioCue | null;
      try {
        cue = predictReadback(text);
      } catch {
        return false;
      }
      return !!cue && queue.predict(cue, speculative);
    },
    onTranscript: (text, timing) =>
      queue.finishTranscript(timing, () => onTranscript(text)),
    onTranscription,
    onBudgetExhausted: exhaustBudget,
    onStatus,
    onMicState,
    onMetric,
  });

  // Prepare only the processor on the unlocked output clock. Device access
  // and the capture graph still begin with the first push-to-talk attempt.
  function prepareLive() {
    if (enabled && liveTranscription && microphone.capable)
      void preparePcmModule(playback.context);
  }

  function announceBudget() {
    if (!budgetNotice || microphone.active) return;
    budgetNotice = false;
    onVoiceSource?.('unavailable', 'radio_budget_exhausted');
  }

  function exhaustBudget() {
    if (budgetExhausted) return;
    budgetExhausted = true;
    budgetNotice = true;
    queue.stopForBudget();
    announceBudget();
  }

  function resetShift() {
    playback.reset();
    budgetNotice = false;
    microphone.cancel();
    queue.silence('shift_reset');
    microphone.releaseMic();
    budgetExhausted = false;
    microphone.resetMetrics();
    queue.resetMetrics();
  }

  const statusController = new AbortController();
  const statusTimer = setTimeout(() => {
    statusController.abort();
    statusUnavailable();
  }, 5000);
  void fetch(api + '/status', {
    cache: 'no-store',
    signal: statusController.signal,
  })
    .then((response) => {
      if (!response.ok) throw new Error('Radio status unavailable');
      return response.json();
    })
    .then((status) => {
      if (enabled !== null) return;
      clearTimeout(statusTimer);
      enabled = !!status?.enabled;
      speculative = status?.speculative === true;
      liveTranscription = status?.liveTranscription === true;
      prepareLive();
      onAvailability?.(
        enabled,
        microphone.capable,
        enabled ? undefined : unavailableReason,
      );
      if (enabled) queue.playNext();
      else queue.disable(unavailableReason);
    }, statusUnavailable);

  function statusUnavailable() {
    if (enabled !== null) return;
    clearTimeout(statusTimer);
    enabled = false;
    unavailableReason = 'status_unavailable';
    onAvailability?.(false, microphone.capable, unavailableReason);
    queue.disable(unavailableReason);
  }

  return {
    start: microphone.start,
    stop: microphone.stop,
    abort: microphone.abort,
    arm: () => microphone.arm(playback.context),
    disarm: microphone.disarm,
    checkRecording: microphone.checkRecording,
    get armed() {
      return microphone.armed;
    },
    say: queue.say,
    busy: () => microphone.active || playback.playing || queue.pending(),
    silence: queue.silence,
    resetShift,
    setSpeed: queue.setSpeed,
    unlock() {
      playback.unlock();
      prepareLive();
    },
    get supported() {
      return !!enabled && !budgetExhausted && microphone.capable;
    },
  };
}
