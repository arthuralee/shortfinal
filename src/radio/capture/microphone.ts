import type { TowerRadioCallbacks, TransmissionTiming } from '../types.ts';
import { createTowerTranscription } from './transcription.ts';

type Timer = ReturnType<typeof setTimeout> | number;

interface Transmission {
  abort: AbortController;
  released: boolean;
  recorder?: MediaRecorder;
  recording?: Promise<Blob | null>;
  started?: number;
  timer?: Timer;
  scenario: string;
  predicted?: boolean;
}

interface MicrophoneOptions {
  api: string;
  enabled(): boolean;
  key(kind: 'down' | 'up'): void;
  onCapture(cold?: boolean): void;
  onDiscard(): void;
  onIdle(): void;
  onSettled(): void;
  onPartial(text: string, scenario: string): boolean;
  onTranscript(text: string, timing: TransmissionTiming): void;
  onBudgetExhausted(): void;
  onStatus: TowerRadioCallbacks['onStatus'];
  onMicState?: TowerRadioCallbacks['onMicState'];
  onMetric?: TowerRadioCallbacks['onMetric'];
}

export function createMicrophone({
  api,
  enabled,
  key,
  onCapture,
  onDiscard,
  onIdle,
  onSettled,
  onPartial,
  onTranscript,
  onBudgetExhausted,
  onStatus,
  onMicState,
  onMetric,
}: MicrophoneOptions) {
  let active: Transmission | null = null;
  const transcription = createTowerTranscription(api, onMetric);
  const Recorder = window.MediaRecorder;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((x) =>
    Recorder?.isTypeSupported?.(x),
  );
  const capable = !!(mime && navigator.mediaDevices?.getUserMedia);
  let mic: MediaStream | null = null,
    micEpoch = 0,
    arming = false;
  function cleanup(t: Transmission) {
    clearTimeout(t.timer);
    t.abort.abort();
    if (t.recorder?.state === 'recording') {
      try {
        t.recorder.stop();
      } catch {}
    }
    if (active === t) active = null;
  }

  function cancel() {
    if (active) cleanup(active);
  }

  function abort() {
    cancel();
    onDiscard();
    onIdle();
    onSettled();
  }
  function releaseMic() {
    micEpoch++;
    arming = false;
    const stream = mic;
    mic = null;
    stream?.getTracks().forEach((track) => track.stop());
    onMicState?.('off');
  }
  function disarm() {
    cancel();
    onDiscard();
    releaseMic();
    onSettled();
  }
  async function arm() {
    if (!enabled() || !capable || arming || mic) return;
    const epoch = ++micEpoch;
    arming = true;
    onMicState?.('arming');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (epoch !== micEpoch) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mic = stream;
      const track = stream.getAudioTracks()[0];
      if (!track) throw new Error('No microphone');
      // Keep the input device running while armed so it does not wake up
      // on the first syllable. No recorder exists outside push-to-talk.
      track.addEventListener(
        'ended',
        () => {
          if (mic === stream) {
            disarm();
            onIdle();
          }
        },
        { once: true },
      );
      onMicState?.('armed');
    } catch (e) {
      if (epoch !== micEpoch) return;
      disarm();
      onStatus(
        'error',
        e &&
          typeof e === 'object' &&
          'name' in e &&
          e.name === 'NotAllowedError'
          ? 'Microphone access was blocked.'
          : 'Could not open the microphone.',
      );
    } finally {
      if (epoch === micEpoch) arming = false;
    }
  }
  function error(t: Transmission, msg: string) {
    if (active !== t) return;
    cleanup(t);
    onDiscard();
    onStatus('error', msg);
    onIdle();
    onSettled();
  }
  function start(sound: boolean, scenario: string) {
    if (!enabled() || !capable || active || !mic) return false;
    const t: Transmission = {
      abort: new AbortController(),
      released: false,
      scenario,
    };
    active = t;
    onCapture();
    try {
      const recorder = (t.recorder = new Recorder(mic, { mimeType: mime })),
        chunks: Blob[] = [];
      t.recording = new Promise<Blob | null>((resolve) => {
        recorder.addEventListener('dataavailable', (e) => {
          if (e.data.size) chunks.push(e.data);
        });
        recorder.addEventListener(
          'stop',
          () => resolve(new Blob(chunks, { type: mime })),
          { once: true },
        );
        recorder.addEventListener(
          'error',
          () => {
            resolve(null);
            error(t, 'Mic recording failed. Hold to try again.');
          },
          { once: true },
        );
      });
      recorder.start();
      t.started = performance.now();
      if (sound) key('down');
      onStatus('listening');
      t.timer = setTimeout(
        () => error(t, 'Transmission exceeded 18 seconds.'),
        18000,
      );
      return true;
    } catch {
      error(t, 'Mic recording failed. Hold to try again.');
      return false;
    }
  }
  function stop(sound = false) {
    const t = active;
    if (!t?.recorder || t.started === undefined || t.released) return false;
    if (sound) key('up');
    if (performance.now() - t.started < 160) {
      error(t, 'Hold while speaking, then release.');
      return true;
    }
    t.released = true;
    const releasedAt = performance.now();
    clearTimeout(t.timer);
    onStatus('processing');
    t.timer = setTimeout(
      () => error(t, 'OpenAI transcription timed out. Hold to try again.'),
      10500,
    );
    try {
      t.recorder.stop();
    } catch {
      error(t, 'Could not finish recording.');
      return true;
    }
    void send(t, releasedAt);
    return true;
  }
  async function send(t: Transmission, releasedAt: number) {
    try {
      const blob = await t.recording;
      if (active !== t) return;
      if (!blob?.size)
        return error(t, 'No mic audio captured. Hold to try again.');
      const uploadAt = performance.now();
      const micSeconds =
        t.started === undefined
          ? undefined
          : Math.min(18, (releasedAt - t.started) / 1000);
      let firstTextAt: number | null = null;
      const result = await transcription.send({
        blob,
        signal: t.abort.signal,
        scenario: t.scenario,
        micSeconds,
        onPartial(partial) {
          firstTextAt ??= performance.now();
          if (active === t && !t.predicted)
            t.predicted = onPartial(partial, t.scenario);
        },
      });
      if (active !== t || !result) return;
      if ('failure' in result) {
        if (result.failure === 'radio_budget_exhausted') {
          onBudgetExhausted();
          return error(t, 'Radio budget exhausted.');
        }
        return error(
          t,
          'OpenAI could not transcribe this call (' + result.failure + ').',
        );
      }
      if (!result.text) return error(t, 'No transmission heard.');
      cleanup(t);
      onStatus('idle');
      onTranscript(result.text, {
        releasedAt,
        uploadAt,
        firstTextAt,
        finalAt: performance.now(),
      });
    } catch {
      error(t, 'OpenAI transcription connection failed. Hold to try again.');
    } finally {
      onSettled();
    }
  }

  function checkRecording(blob: Blob, scenario: string, { cold = true } = {}) {
    if (
      !enabled() ||
      active ||
      !(blob instanceof Blob) ||
      !blob.size ||
      blob.size > 768000 ||
      !/^audio\/(?:webm|mp4)(?:;|$)/.test(blob.type)
    )
      return false;
    const releasedAt = performance.now();
    const t: Transmission = (active = {
      scenario,
      released: true,
      abort: new AbortController(),
      recording: Promise.resolve(blob),
    });
    onCapture(cold);
    onStatus('processing');
    t.timer = setTimeout(
      () => error(t, 'OpenAI transcription timed out.'),
      10500,
    );
    void send(t, releasedAt);
    return true;
  }

  return {
    start,
    stop,
    abort,
    arm,
    disarm,
    checkRecording,
    cancel,
    releaseMic,
    resetMetrics: transcription.resetMetrics,
    get active() {
      return !!active;
    },
    get armed() {
      return !!mic;
    },
    capable,
  };
}
