import type { ShiftEvent } from '../game/types.ts';
import type { RadioCue, ReadbackTiming } from './types.ts';

type Timer = ReturnType<typeof setTimeout> | number;

interface Transmission {
  abort: AbortController;
  released: boolean;
  recorder?: MediaRecorder;
  track?: MediaStreamTrack;
  recording?: Promise<Blob>;
  started?: number;
  releasedAt?: number;
  timer?: Timer;
  scenario?: string;
}

interface TransmissionTiming {
  releasedAt: number;
  uploadAt: number;
  firstTextAt: number | null;
  finalAt: number;
}

interface Readback {
  cue: RadioCue;
  key: string;
  ctrl?: AbortController;
  prepared?: Promise<void>;
  wav?: ArrayBuffer;
  failure?: string;
  replyText?: string;
}

interface QueuedReadback extends Readback {
  queuedAt: number;
  onSpeech?: (audible: boolean, replyText?: string) => void;
  timing?: TransmissionTiming;
}

interface TowerRadioCallbacks {
  api?: string;
  onStatus(state: string, detail?: string): void;
  onTranscript(text: string): void;
  predictReadback?(text: string): RadioCue | null;
  onAvailability?(
    enabled: boolean,
    capable: boolean,
    reason?: 'missing_key' | 'status_unavailable',
  ): void;
  onVoiceSource?(source: string, reason?: string): void;
  onMicState?(state: 'off' | 'arming' | 'armed'): void;
  onTiming?(timing: ReadbackTiming): void;
}
import { createVhfRadio } from './vhf.ts';
import {
  DEFAULT_RADIO_TEMPO,
  pilotRadioTempo,
  withRadioTempo,
} from './radio-tempo.ts';

// Support UTF-8/network frame splits; only a done event is authoritative.
export async function readTowerTranscript(
  response: Response,
  onPartial?: (text: string) => void,
): Promise<string> {
  if (!response.headers.get('content-type')?.includes('text/event-stream'))
    return (await response.json()).text;
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    partial = '',
    bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('No finalized transcript');
      bytes += value.byteLength;
      if (bytes > 64_000) throw new Error('Transcript stream overflow');
      buffer += decoder.decode(value, { stream: true });
      for (let m; (m = /\r?\n\r?\n/.exec(buffer));) {
        const frame = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const data = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data || data === '[DONE]') continue;
        const e = JSON.parse(data);
        if (e.type === 'transcript.text.done') {
          if (typeof e.text !== 'string' || e.text.length > 600)
            throw new Error('Invalid final transcript');
          return e.text;
        }
        if (e.type === 'error') throw new Error('Transcription stream failed');
        if (e.type === 'transcript.text.delta' && typeof e.delta === 'string') {
          partial += e.delta;
          if (partial.length > 600)
            throw new Error('Invalid partial transcript');
          onPartial?.(partial);
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
const cueKey = (q: RadioCue) =>
  JSON.stringify([
    q.scenario ?? '',
    q.station ?? '',
    q.id,
    q.radio ?? q.action ?? '',
    q.actions ?? [],
    q.rwy ?? '',
    q.holdRunway ?? '',
    q.cause ?? '',
    q.lead ?? '',
    q.taxiTo ?? '',
  ]);

async function failure(r: Response) {
  const v = await r.json().catch(() => null);
  const code = v?.code;
  return typeof code === 'string' && /^[a-z0-9_]{1,60}$/.test(code)
    ? code
    : 'http_' + r.status;
}
export function readbackCue(scenario: string, e: ShiftEvent): RadioCue {
  return {
    scenario,
    id: e.id,
    radio: e.radio,
    ...(e.rwy ? { rwy: e.rwy } : {}),
    ...(e.holdRunway ? { holdRunway: e.holdRunway } : {}),
    ...(e.cause ? { cause: e.cause } : {}),
  };
}
export async function requestReadback(
  cue: RadioCue,
  signal: AbortSignal,
  api = './api/radio',
): Promise<Pick<Readback, 'wav' | 'replyText' | 'failure'>> {
  const response = await fetch(api + (cue.dialogue ? '/reply' : '/readback'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cue),
    signal,
  });
  if (!response.ok) return { failure: await failure(response) };
  if (
    cue.dialogue &&
    response.headers.get('content-type')?.includes('application/json')
  ) {
    const result = await response.json();
    return { replyText: result.text, failure: result.code };
  }
  return {
    wav: await response.arrayBuffer(),
    replyText: cue.dialogue
      ? decodeURIComponent(response.headers.get('X-Pilot-Reply') ?? '')
      : undefined,
  };
}

export function createTowerRadio({
  api = './api/radio',
  onStatus,
  onTranscript,
  predictReadback,
  onAvailability,
  onVoiceSource,
  onMicState,
  onTiming,
}: TowerRadioCallbacks) {
  const vhf = createVhfRadio((state) => {
    if (state === 'running') {
      audioPending = false;
      if (playing && audioNotice) {
        audioNotice = false;
        onVoiceSource?.('openai');
      }
      playNext();
    } else if (playing || speechQueue.length) waitingForAudio();
  });
  let enabled: boolean | null = null,
    active: Transmission | null = null;
  let generation = 0,
    speechQueue: QueuedReadback[] = [],
    speaking = false,
    playing: ReturnType<ReturnType<typeof createVhfRadio>['play']> = null;
  const pendingReadbacks = new Set<AbortController>(),
    voiceCache = new Map<string, ArrayBuffer>();
  let prepared: Readback | null = null,
    completing: TransmissionTiming | null = null;
  let audioPending = false,
    audioAttempt = 0,
    audioWaitTimer: Timer = 0,
    audioNotice = false;
  const maxQueueAge = 20_000;
  const Recorder = window.MediaRecorder;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((x) =>
    Recorder?.isTypeSupported?.(x),
  );
  const capable = !!(mime && navigator.mediaDevices?.getUserMedia);
  fetch(api + '/status', { cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error('Radio status unavailable');
      return r.json();
    })
    .then((v) => {
      enabled = !!v?.enabled;
      onAvailability?.(enabled, capable, enabled ? undefined : 'missing_key');
      if (enabled) playNext();
      else speechQueue = [];
    })
    .catch(() => {
      enabled = false;
      speechQueue = [];
      onAvailability?.(false, capable, 'status_unavailable');
    });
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
  function discardPrepared() {
    prepared?.ctrl?.abort();
    prepared = null;
  }
  function abort() {
    if (active) cleanup(active);
    discardPrepared();
  }
  function disarm() {
    micEpoch++;
    arming = false;
    abort();
    const stream = mic;
    mic = null;
    stream?.getTracks().forEach((track) => track.stop());
    onMicState?.('off');
  }
  async function arm() {
    if (!enabled || !capable || arming || mic) return;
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
          if (mic === stream) disarm();
        },
        { once: true },
      );
      onMicState?.('armed');
    } catch (e) {
      if (epoch !== micEpoch) return;
      disarm();
      onStatus(
        'error',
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
    discardPrepared();
    onStatus('error', msg);
    playNext();
  }
  function start(sound = false, scenario?: string) {
    if (!enabled || !capable || active || !mic) return false;
    silence();
    const t: Transmission = {
      abort: new AbortController(),
      released: false,
      scenario,
    };
    active = t;
    try {
      t.track = mic.getAudioTracks()[0];
      const recorder = (t.recorder = new Recorder(mic, { mimeType: mime })),
        chunks = [];
      t.recording = new Promise<Blob>((resolve) => {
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
      if (sound) vhf.key('down');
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
    if (!t || t.released) return false;
    if (sound) vhf.key('up');
    if (performance.now() - t.started < 160) {
      error(t, 'Hold while speaking, then release.');
      return true;
    }
    t.released = true;
    t.releasedAt = performance.now();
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
    void send(t);
    return true;
  }
  async function send(t: Transmission) {
    try {
      const blob = await t.recording;
      if (active !== t) return;
      if (!blob?.size)
        return error(t, 'No mic audio captured. Hold to try again.');
      const uploadAt = performance.now();
      let firstTextAt = null;
      const r = await fetch(api + '/transcribe', {
        method: 'POST',
        headers: {
          'Content-Type': blob.type,
          Accept: 'text/event-stream, application/json',
          ...(t.scenario ? { 'X-Short-Final-Scenario': t.scenario } : {}),
        },
        body: blob,
        signal: t.abort.signal,
      });
      if (active !== t) return;
      if (!r.ok) {
        const code = await failure(r);
        return error(
          t,
          'OpenAI could not transcribe this call (' + code + ').',
        );
      }
      const data = await readTowerTranscript(r, (partial) => {
        firstTextAt ??= performance.now();
        if (active !== t || prepared || typeof predictReadback !== 'function')
          return;
        let cue;
        try {
          cue = predictReadback(partial);
        } catch {
          return;
        }
        if (!cue || voiceCache.has(cueKey(cue))) return;
        // At most one speculative request per push-to-talk. It never enters the radio queue.
        prepared = { cue, key: cueKey(cue) };
        void prepareReadback(prepared);
      });
      if (active !== t) return;
      const text =
        typeof data === 'string' && data.length <= 600 ? data.trim() : '';
      if (!text) return error(t, 'No transmission heard.');
      cleanup(t);
      onStatus('idle');
      completing = {
        releasedAt: t.releasedAt,
        uploadAt,
        firstTextAt,
        finalAt: performance.now(),
      };
      try {
        onTranscript(text);
      } finally {
        completing = null;
        discardPrepared();
        playNext();
      }
    } catch {
      error(t, 'OpenAI transcription connection failed. Hold to try again.');
    }
  }
  function waitingForAudio() {
    if (audioPending || audioNotice || (!speechQueue.length && !playing))
      return;
    audioNotice = true;
    onVoiceSource?.('unavailable', 'audio_needs_tap');
  }
  function unlock() {
    const attempt = ++audioAttempt;
    audioPending = true;
    audioNotice = false;
    const pending = vhf.unlock(); // Must run in the actual tap, before awaiting anything.
    clearTimeout(audioWaitTimer);
    audioWaitTimer = setTimeout(() => {
      if (attempt !== audioAttempt) return;
      audioPending = false;
      if (vhf.context?.state === 'running') playNext();
      else waitingForAudio();
    }, 850);
    pending.then((ready) => {
      if (attempt !== audioAttempt) return;
      clearTimeout(audioWaitTimer);
      audioPending = false;
      if (ready || vhf.context?.state === 'running') playNext();
      else waitingForAudio();
    });
  }
  function silence() {
    discardPrepared();
    generation++;
    speechQueue = [];
    speaking = false;
    audioNotice = false;
    for (const ctrl of pendingReadbacks) ctrl.abort();
    pendingReadbacks.clear();
    if (playing) {
      try {
        playing.stop();
      } catch {}
      playing = null;
    }
    vhf.silence();
  }
  function say(
    cue: RadioCue,
    onSpeech?: (audible: boolean, replyText?: string) => void,
    { measure = false } = {},
  ) {
    if (enabled === false) {
      onVoiceSource?.('unavailable', 'missing_key');
      return false;
    }
    const key = cueKey(cue),
      spec = !cue.dialogue && prepared?.key === key ? prepared : null;
    if (spec) prepared = null;
    const timing = measure && completing ? completing : null;
    if (timing) completing = null;
    speechQueue.push(
      Object.assign(spec ?? { cue, key }, {
        onSpeech,
        timing,
        queuedAt: Date.now(),
      }),
    );
    if (speechQueue.length > 8) speechQueue.shift()?.ctrl?.abort();
    playNext();
    return true;
  }
  function prepareReadback(q: Readback) {
    if (q.prepared) return q.prepared;
    const dialogue = q.cue.dialogue;
    if (!dialogue && voiceCache.has(q.key)) {
      q.wav = voiceCache.get(q.key);
      return Promise.resolve();
    }
    const ctrl = (q.ctrl = new AbortController());
    pendingReadbacks.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), dialogue ? 14500 : 9500);
    q.prepared = (async () => {
      try {
        Object.assign(q, await requestReadback(q.cue, ctrl.signal, api));
        if (
          !dialogue &&
          q.wav?.byteLength > 44 &&
          q.wav.byteLength <= 720000 &&
          !ctrl.signal.aborted
        ) {
          voiceCache.set(q.key, q.wav);
          if (voiceCache.size > 24)
            voiceCache.delete(voiceCache.keys().next().value);
        }
      } catch {
        q.failure = ctrl.signal.aborted
          ? 'provider_timeout'
          : 'provider_connection_failed';
      } finally {
        clearTimeout(timer);
        pendingReadbacks.delete(ctrl);
        q.ctrl = null;
      }
    })();
    return q.prepared;
  }
  function primeRadio() {
    // Only the next call gets a head start. On an idle channel the current
    // and next calls may synthesize concurrently; playback is still FIFO.
    for (const q of speechQueue.slice(0, speaking ? 1 : 2)) {
      if (pendingReadbacks.size >= 2) break;
      if (!q.prepared) void prepareReadback(q);
    }
  }
  async function playNext() {
    if (active || !speechQueue.length || !enabled) return;
    const context = vhf.context;
    if (
      !speechQueue[0].cue.dialogue?.textOnly &&
      context?.state !== 'running'
    ) {
      waitingForAudio();
      return;
    }
    speechQueue = speechQueue.filter((q) => {
      const fresh = Date.now() - q.queuedAt <= maxQueueAge;
      if (!fresh) q.ctrl?.abort();
      return fresh;
    });
    if (!speechQueue.length) return;
    primeRadio();
    if (speaking) return;
    const q = speechQueue.shift(),
      token = generation;
    audioNotice = false;
    speaking = true;
    try {
      await prepareReadback(q);
      if (token !== generation || active) return;
      if (!q.wav && q.replyText) q.onSpeech?.(false, q.replyText);
      if (q.failure) {
        onVoiceSource?.('unavailable', q.failure);
        return;
      }
      if (!q.wav && q.cue.dialogue?.textOnly) return;
      if (vhf.context !== context || context.state !== 'running') {
        speechQueue.unshift(q);
        waitingForAudio();
        return;
      }
      const buf = await context.decodeAudioData(q.wav.slice(0));
      if (token !== generation || active) return;
      if (vhf.context !== context || context.state !== 'running') {
        speechQueue.unshift(q);
        waitingForAudio();
        return;
      }
      const filtered = q.cue?.station !== 'tower';
      const tempo = filtered ? pilotRadioTempo(q.cue.id) : DEFAULT_RADIO_TEMPO;
      const onSpeech = (audible: boolean) => {
        if (audible && q.timing) {
          const at = performance.now(),
            t = q.timing;
          q.timing = null;
          onTiming?.({
            totalMs: at - t.releasedAt,
            captureMs: t.uploadAt - t.releasedAt,
            transcribeMs: t.finalAt - t.uploadAt,
            firstTextMs:
              t.firstTextAt === null ? null : t.firstTextAt - t.uploadAt,
            postFinalMs: at - t.finalAt,
          });
        }
        q.onSpeech?.(audible, audible ? q.replyText : undefined);
      };
      const playback = (playing = vhf.play(
        withRadioTempo(context, buf, tempo),
        { filtered, onSpeech: q.onSpeech || q.timing ? onSpeech : undefined },
      ));
      onVoiceSource?.('openai');
      primeRadio();
      await playback.done;
      await new Promise((resolve) => setTimeout(resolve, filtered ? 112 : 45));
    } catch {
      if (token !== generation || active) return;
      if (q.wav && (vhf.context !== context || context.state !== 'running')) {
        speechQueue.unshift(q);
        waitingForAudio();
        return;
      }
      onVoiceSource?.('unavailable', 'playback_failed');
    } finally {
      if (token === generation) {
        playing = null;
        speaking = false;
        playNext();
      }
    }
  }
  function checkRecording(blob, { cold = true } = {}) {
    if (
      !enabled ||
      active ||
      !(blob instanceof Blob) ||
      !blob.size ||
      blob.size > 768000 ||
      !/^audio\/(?:webm|mp4)(?:;|$)/.test(blob.type)
    )
      return false;
    silence();
    if (cold) voiceCache.clear();
    const t: Transmission = (active = {
      released: true,
      releasedAt: performance.now(),
      abort: new AbortController(),
      recording: Promise.resolve(blob),
    });
    onStatus('processing');
    t.timer = setTimeout(
      () => error(t, 'OpenAI transcription timed out.'),
      10500,
    );
    void send(t);
    return true;
  }
  return {
    start,
    stop,
    abort,
    arm,
    disarm,
    checkRecording,
    get armed() {
      return !!mic;
    },
    say,
    silence,
    unlock,
    get supported() {
      return !!enabled && capable;
    },
  };
}
