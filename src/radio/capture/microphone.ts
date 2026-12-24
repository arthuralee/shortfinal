import { encodeRoster } from '../transcription-roster.ts';
import type {
  TowerRadioCallbacks,
  TranscriptionUpdate,
  TransmissionTiming,
} from '../types.ts';
import {
  canUploadAfterLiveFailure,
  createLiveTranscription,
  minLivePcmBytes,
} from './live-transcription.ts';
import { createPcmCapture } from './pcm.ts';
import { createTowerTranscription } from './transcription.ts';

type Timer = ReturnType<typeof setTimeout> | number;
type PcmCapture = NonNullable<ReturnType<typeof createPcmCapture>>;

interface LiveTurn {
  pcm: NonNullable<ReturnType<PcmCapture['start']>>;
  socket: NonNullable<
    ReturnType<ReturnType<typeof createLiveTranscription>['start']>
  >;
  bytes: number;
  firstTextAt: number | null;
  committedAt?: number;
}

interface Transmission {
  abort: AbortController;
  releasedAt?: number;
  recorder?: MediaRecorder;
  recording?: Promise<Blob | null>;
  started?: number;
  timer?: Timer;
  live?: LiveTurn;
  scenario: string;
  roster?: string;
  predicted?: boolean;
  progress: Omit<
    Exclude<TranscriptionUpdate, { state: 'started' }>,
    'state' | 'reason' | 'timing'
  >;
}

interface MicrophoneOptions {
  api: string;
  enabled(): boolean;
  liveEnabled(): boolean;
  key(kind: 'down' | 'up'): void;
  onCapture(cold?: boolean): void;
  onDiscard(): void;
  onIdle(): void;
  onSettled(): void;
  onPartial(text: string, scenario: string): boolean;
  onTranscript(text: string, timing: TransmissionTiming): void;
  onTranscription?: TowerRadioCallbacks['onTranscription'];
  onBudgetExhausted(): void;
  onStatus: TowerRadioCallbacks['onStatus'];
  onMicState?: TowerRadioCallbacks['onMicState'];
  onMetric?: TowerRadioCallbacks['onMetric'];
}

export function createMicrophone({
  api,
  enabled,
  liveEnabled,
  key,
  onCapture,
  onDiscard,
  onIdle,
  onSettled,
  onPartial,
  onTranscript,
  onTranscription,
  onBudgetExhausted,
  onStatus,
  onMicState,
  onMetric,
}: MicrophoneOptions) {
  let active: Transmission | null = null;
  const transcription = createTowerTranscription(api, onMetric);
  const live = createLiveTranscription(api, onMetric);
  const Recorder = window.MediaRecorder;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((x) =>
    Recorder?.isTypeSupported?.(x),
  );
  const capable = !!(mime && navigator.mediaDevices?.getUserMedia);
  let mic: MediaStream | null = null,
    micEpoch = 0,
    arming = false;
  let pcm: PcmCapture | undefined;

  function endLive(t: Transmission) {
    const turn = t.live;
    t.live = undefined;
    turn?.socket.close();
    turn?.pcm.abort();
  }

  function cleanup(t: Transmission) {
    clearTimeout(t.timer);
    endLive(t);
    if (active === t) active = null;
    t.abort.abort();
    if (t.recorder?.state === 'recording') {
      try {
        t.recorder.stop();
      } catch {}
    }
  }

  function cancel(reason = 'shift_reset') {
    if (!active) return;
    onTranscription?.({ ...active.progress, state: 'failed', reason });
    cleanup(active);
  }

  function abort(reason = 'capture_cancelled') {
    cancel(reason);
    onDiscard();
    onIdle();
    onSettled();
  }
  function releaseMic() {
    micEpoch++;
    arming = false;
    const stream = mic;
    mic = null;
    live.close();
    pcm?.close();
    pcm = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    onMicState?.('off');
  }
  function disarm(reason = 'mic_disarmed') {
    cancel(reason);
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
      if (liveEnabled()) pcm = createPcmCapture();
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
            disarm('mic_disconnected');
            onIdle();
          }
        },
        { once: true },
      );
      if (pcm) {
        live.warm();
        // Give the first hold a live capture path, but fall back to the
        // recorder if loading the worklet would stall push-to-talk.
        let timer: Timer | undefined;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 200);
        });
        await Promise.race([pcm.attach(stream), timeout]);
        clearTimeout(timer);
        if (epoch !== micEpoch) return;
      }
      arming = false;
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
    }
  }
  function error(
    t: Transmission,
    reason: string,
    msg: string,
    timing?: TransmissionTiming,
  ) {
    if (active !== t) return;
    cleanup(t);
    onTranscription?.({ ...t.progress, state: 'failed', reason, timing });
    onDiscard();
    onStatus('error', msg);
    onIdle();
    onSettled();
  }
  function start(sound: boolean, scenario: string, ids?: readonly string[]) {
    if (!enabled() || !capable || active || !mic) return false;
    const t: Transmission = {
      abort: new AbortController(),
      scenario,
      roster: ids && encodeRoster(ids),
      progress: { partial: false },
    };
    active = t;
    onCapture();
    onTranscription?.({ state: 'started' });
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
            if (!t.live)
              error(
                t,
                'recording_failed',
                'Mic recording failed. Hold to try again.',
              );
          },
          { once: true },
        );
      });
      recorder.start();
      t.started = performance.now();
      if (sound) key('down');
      onStatus('listening');
      t.timer = setTimeout(
        () => error(t, 'capture_timeout', 'Transmission exceeded 18 seconds.'),
        18000,
      );
      startLive(t);
      return true;
    } catch {
      error(t, 'recording_failed', 'Mic recording failed. Hold to try again.');
      return false;
    }
  }
  function stop(sound = false) {
    const t = active;
    if (!t?.recorder || t.started === undefined || t.releasedAt !== undefined)
      return false;
    if (sound) key('up');
    if (performance.now() - t.started < 160) {
      error(t, 'capture_too_short', 'Hold while speaking, then release.');
      return true;
    }
    const releasedAt = (t.releasedAt = performance.now());
    clearTimeout(t.timer);
    onStatus('processing');
    try {
      t.recorder.stop();
    } catch {
      if (!t.live) {
        error(t, 'recording_failed', 'Could not finish recording.');
        return true;
      }
      t.recording = undefined;
    }
    const turn = t.live;
    if (!turn) startUpload(t, releasedAt);
    else {
      t.timer = setTimeout(() => liveFailed(t, turn), 1000);
      try {
        turn.pcm.stop();
      } catch {
        liveFailed(t, turn);
      }
    }
    return true;
  }

  function startLive(t: Transmission) {
    if (!pcm || !liveEnabled()) return;
    let turn: LiveTurn;
    const capture = pcm.start({
      onFrame(frame) {
        turn.bytes += frame.byteLength;
        turn.socket.append(frame);
      },
      onFlushed() {
        if (turn.bytes >= minLivePcmBytes) turn.socket.commit();
        else liveFailed(t, turn);
      },
      onFailure: () => liveFailed(t, turn),
    });
    if (!capture) return;
    const socket = live.start(t, {
      onPartial(text) {
        if (!text) return;
        turn.firstTextAt ??= performance.now();
        preview(t, text);
      },
      onCommit(at) {
        turn.committedAt = at;
        clearTimeout(t.timer);
        t.timer = setTimeout(() => liveFailed(t, turn), 10500);
      },
      onFinal(text) {
        if (t.releasedAt === undefined || turn.committedAt === undefined)
          return;
        const uploadAt = turn.committedAt;
        try {
          finish(t, text, {
            releasedAt: t.releasedAt,
            uploadAt,
            firstTextAt:
              turn.firstTextAt === null
                ? null
                : Math.max(turn.firstTextAt, uploadAt),
            finalAt: performance.now(),
          });
          if (mic && enabled()) live.warm();
        } finally {
          onSettled();
        }
      },
      onFailure: (code) => liveFailed(t, turn, code),
    });
    if (!socket) return capture.abort();
    turn = t.live = { pcm: capture, socket, bytes: 0, firstTextAt: null };
    t.progress.transport = 'live';
    socket.begin();
  }

  function preview(t: Transmission, text: string) {
    if (active !== t || !text.trim()) return;
    t.progress.partial = true;
    if (!t.predicted) t.predicted = onPartial(text, t.scenario);
  }

  function liveFailed(t: Transmission, turn: LiveTurn, code?: string) {
    if (active !== t || t.live !== turn) return;
    endLive(t);
    if (code !== undefined && !canUploadAfterLiveFailure(code))
      return transcriptionError(t, code);
    t.progress.liveFallback = code ?? 'live_incomplete';
    if (t.predicted) onDiscard();
    if (t.releasedAt !== undefined) startUpload(t, t.releasedAt);
  }

  function startUpload(t: Transmission, releasedAt: number) {
    if (active !== t) return;
    clearTimeout(t.timer);
    t.progress.transport = 'upload';
    t.timer = setTimeout(
      () =>
        error(
          t,
          'transcription_timeout',
          'OpenAI transcription timed out. Hold to try again.',
        ),
      10500,
    );
    void send(t, releasedAt);
  }

  function transcriptionError(t: Transmission, code: string) {
    if (code === 'radio_budget_exhausted') {
      onBudgetExhausted();
      return error(t, code, 'Radio budget exhausted.');
    }
    error(t, code, 'OpenAI could not transcribe this call (' + code + ').');
  }

  function finish(t: Transmission, text: string, timing: TransmissionTiming) {
    if (active !== t) return;
    if (!text.trim())
      return error(
        t,
        t.progress.partial
          ? 'partial_without_final_text'
          : 'empty_transcription',
        t.progress.partial
          ? 'No final transcript. Hold to try again.'
          : 'Transcription returned no text. Hold to try again.',
        timing,
      );
    cleanup(t);
    onTranscription?.({ ...t.progress, state: 'final', timing });
    onStatus('idle');
    onTranscript(text, timing);
  }

  async function send(t: Transmission, releasedAt: number) {
    try {
      const blob = await t.recording;
      if (active !== t) return;
      if (!enabled())
        return error(t, 'radio_budget_exhausted', 'Radio budget exhausted.');
      if (!blob?.size)
        return error(
          t,
          'empty_capture',
          'No mic audio captured. Hold to try again.',
        );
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
        roster: t.roster,
        micSeconds,
        onPartial(partial) {
          firstTextAt ??= performance.now();
          preview(t, partial);
        },
      });
      if (active !== t || !result) return;
      if ('failure' in result) return transcriptionError(t, result.failure);
      finish(t, result.text, {
        releasedAt,
        uploadAt,
        firstTextAt,
        finalAt: performance.now(),
      });
    } catch {
      error(
        t,
        'transcription_connection_failed',
        'OpenAI transcription connection failed. Hold to try again.',
      );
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
      progress: { partial: false },
      releasedAt,
      abort: new AbortController(),
      recording: Promise.resolve(blob),
    });
    onCapture(cold);
    onTranscription?.({ state: 'started' });
    onStatus('processing');
    startUpload(t, releasedAt);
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
      return !!mic && !arming;
    },
    capable,
  };
}
