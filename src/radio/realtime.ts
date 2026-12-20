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
  predicted?: boolean;
}

interface TransmissionTiming {
  releasedAt: number;
  uploadAt: number;
  firstTextAt: number | null;
  finalAt: number;
}

interface ReadbackResult {
  wav?: ArrayBuffer;
  failure?: string;
  replyText?: string;
}

interface ReadbackWork {
  key: string | null;
  controller?: AbortController;
  timer?: Timer;
  users: number;
  result?: ReadbackResult;
}

interface DecodeAttempt {
  context: AudioContext;
  buffer?: AudioBuffer;
  failed?: boolean;
  retry?: boolean;
  readyAt?: number;
}

interface PreparedReadback {
  work?: ReadbackWork;
  decoded?: DecodeAttempt;
}

interface Prediction extends PreparedReadback {
  key: string;
  startedAt: number;
}

type RadioPriority = 'urgent' | 'normal' | 'routine';
type RadioTerminal =
  'unavailable' | 'interrupted' | 'expired' | 'dropped' | 'completed';

interface RadioDeliveryOptions {
  measure?: boolean;
  priority?: RadioPriority;
  onState?: (state: 'generating' | RadioTerminal, reason?: string) => void;
}

interface QueuedReadback extends PreparedReadback {
  cue: RadioCue;
  key: string | null;
  priority: RadioPriority;
  queuedAt: number;
  predictedAt?: number;
  matchedAt?: number;
  onSpeech?: (audible: boolean, replyText?: string) => void;
  onState?: RadioDeliveryOptions['onState'];
  timing?: TransmissionTiming;
  terminal?: RadioTerminal;
  heard?: boolean;
}

interface Playback {
  call: QueuedReadback;
  audio: ReturnType<ReturnType<typeof createVhfRadio>['play']>;
  timer: Timer;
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
  onMetric?(name: string, value?: number): void;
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
  onUsage?: (usage: unknown) => void,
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
          if (e.radioUsage !== undefined) onUsage?.(e.radioUsage);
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

function numericUsage(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, amount]) =>
        typeof amount === 'number' && Number.isFinite(amount) && amount >= 0,
    ),
  );
}

function responseUsage(headers: Headers) {
  try {
    return numericUsage(JSON.parse(headers.get('X-Radio-Usage') ?? 'null'));
  } catch {
    return {};
  }
}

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
  onResponse?: (headers: Headers) => void,
): Promise<ReadbackResult> {
  const response = await fetch(api + (cue.dialogue ? '/reply' : '/readback'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cue),
    signal,
  });
  onResponse?.(response.headers);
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
  onMetric,
}: TowerRadioCallbacks) {
  const vhf = createVhfRadio((state) => {
    if (state === 'running') {
      audioPending = false;
      if (playing && audioNotice) {
        audioNotice = false;
        onVoiceSource?.('openai');
      }
      playNext();
    } else if (state === 'closed' && playing) {
      stopPlayback('audio_closed');
      playNext();
    } else waitingForAudio();
  });
  let enabled: boolean | null = null,
    unavailableReason: 'missing_key' | 'status_unavailable' = 'missing_key',
    speculative = false,
    budgetExhausted = false,
    budgetNotice = false,
    metricEpoch = 0,
    active: Transmission | null = null;
  const speechQueue: QueuedReadback[] = [],
    pendingReadbacks = new Set<ReadbackWork>(),
    inFlight = new Map<string, ReadbackWork>(),
    voiceCache = new Map<string, { wav: ArrayBuffer; scenario?: string }>();
  let playing: Playback | null = null,
    prepared: Prediction | null = null,
    completing: TransmissionTiming | null = null,
    queueTimer: Timer = 0,
    speed = 1;
  let audioPending = false,
    audioAttempt = 0,
    audioWaitTimer: Timer = 0,
    audioNotice = false;
  const maxWaiting = 8,
    maxQueueAge = 20_000,
    priorityRank = { urgent: 0, normal: 1, routine: 2 };
  const Recorder = window.MediaRecorder;
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((x) =>
    Recorder?.isTypeSupported?.(x),
  );
  const capable = !!(mime && navigator.mediaDevices?.getUserMedia);
  const statusController = new AbortController();
  const statusTimer = setTimeout(() => {
    statusController.abort();
    statusUnavailable();
  }, 5000);
  fetch(api + '/status', { cache: 'no-store', signal: statusController.signal })
    .then((r) => {
      if (!r.ok) throw new Error('Radio status unavailable');
      return r.json();
    })
    .then((v) => {
      if (enabled !== null) return;
      clearTimeout(statusTimer);
      enabled = !!v?.enabled;
      speculative = v?.speculative === true;
      onAvailability?.(enabled, capable, enabled ? undefined : 'missing_key');
      if (enabled) playNext();
      else clearWaiting('unavailable', unavailableReason);
    }, statusUnavailable);
  function statusUnavailable() {
    if (enabled !== null) return;
    clearTimeout(statusTimer);
    enabled = false;
    unavailableReason = 'status_unavailable';
    onAvailability?.(false, capable, unavailableReason);
    clearWaiting('unavailable', unavailableReason);
  }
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
    if (!prepared) return;
    releaseWork(prepared);
    prepared = null;
    onMetric?.('prediction_discarded');
  }
  function abort() {
    if (active) cleanup(active);
    discardPrepared();
    playNext();
    announceBudget();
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
    if (active) cleanup(active);
    discardPrepared();
    releaseMic();
    announceBudget();
  }
  async function arm() {
    if (!enabled || budgetExhausted || !capable || arming || mic) return;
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
            playNext();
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
    announceBudget();
  }
  function start(sound = false, scenario?: string) {
    if (!enabled || budgetExhausted || !capable || active || !mic) return false;
    const t: Transmission = {
      abort: new AbortController(),
      released: false,
      scenario,
    };
    active = t;
    silence('push_to_talk');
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
    const epoch = metricEpoch;
    let micSeconds: number | undefined,
      usage: Record<string, number> = {},
      recorded = false;
    function recordTransmission() {
      if (recorded) return;
      recorded = true;
      if (usage.micSeconds === undefined && micSeconds !== undefined)
        usage.micSeconds = micSeconds;
      recordUsage(usage, epoch);
    }
    try {
      const blob = await t.recording;
      if (active !== t) return;
      if (!blob?.size)
        return error(t, 'No mic audio captured. Hold to try again.');
      const uploadAt = performance.now();
      if (t.started !== undefined)
        micSeconds = Math.min(18, (t.releasedAt - t.started) / 1000);
      let firstTextAt = null;
      onMetric?.('radio_request');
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
      if (epoch === metricEpoch) onMetric?.('radio_response');
      usage = responseUsage(r.headers);
      if (active !== t) return;
      if (!r.ok) {
        recordTransmission();
        const code = await failure(r);
        if (code === 'radio_budget_exhausted' && active === t) {
          exhaustBudget();
          error(t, 'Radio budget exhausted.');
          return;
        }
        return error(
          t,
          'OpenAI could not transcribe this call (' + code + ').',
        );
      }
      const data = await readTowerTranscript(
        r,
        (partial) => {
          firstTextAt ??= performance.now();
          if (active === t) predict(t, partial);
        },
        (reported) => {
          const final = numericUsage(reported);
          if (final.estimatedUsd !== undefined) delete usage.unpricedAttempts;
          Object.assign(usage, final);
        },
      );
      recordTransmission();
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
    } finally {
      recordTransmission();
      announceBudget();
    }
  }
  function waitingForAudio() {
    if (
      audioPending ||
      audioNotice ||
      (!playing && !speechQueue.some((call) => !call.cue.dialogue?.textOnly))
    )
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
  function recordUsage(usage: Record<string, number>, epoch: number) {
    if (epoch !== metricEpoch) return;
    for (const [name, value] of Object.entries(usage)) onMetric?.(name, value);
  }
  function releaseWork(call: PreparedReadback) {
    const work = call.work;
    if (!work) return;
    call.work = null;
    if (--work.users || work.result) return;
    retireWork(work);
    work.controller.abort();
  }
  function retireWork(work: ReadbackWork) {
    clearTimeout(work.timer);
    pendingReadbacks.delete(work);
    if (inFlight.get(work.key) === work) inFlight.delete(work.key);
  }
  function finish(call: QueuedReadback, state: RadioTerminal, reason?: string) {
    if (call.terminal) return;
    call.terminal = state;
    const index = speechQueue.indexOf(call);
    if (index !== -1) speechQueue.splice(index, 1);
    const replyText = call.work?.result?.replyText;
    releaseWork(call);
    if (state === 'expired' || state === 'dropped' || state === 'interrupted')
      onMetric?.('radio_' + state);
    if (replyText && !call.heard) call.onSpeech?.(false, replyText);
    call.onState?.(state, reason);
  }
  function clearWaiting(state: RadioTerminal, reason: string) {
    clearTimeout(queueTimer);
    for (const call of speechQueue.splice(0)) finish(call, state, reason);
  }
  function stopPlayback(reason: string) {
    if (!playing) return;
    const playback = playing;
    playing = null;
    clearTimeout(playback.timer);
    playback.audio.stop();
    vhf.silence();
    finish(playback.call, 'interrupted', reason);
  }
  function silence(reason = 'silenced') {
    discardPrepared();
    audioNotice = false;
    clearWaiting('interrupted', reason);
    stopPlayback(reason);
    vhf.silence();
  }
  function resetShift() {
    audioAttempt++;
    clearTimeout(audioWaitTimer);
    audioPending = false;
    budgetNotice = false;
    if (active) cleanup(active);
    silence('shift_reset');
    releaseMic();
    budgetExhausted = false;
    metricEpoch++;
  }
  function announceBudget() {
    if (!budgetNotice || active) return;
    budgetNotice = false;
    onVoiceSource?.('unavailable', 'radio_budget_exhausted');
  }
  function exhaustBudget() {
    if (budgetExhausted) return;
    budgetExhausted = true;
    budgetNotice = true;
    discardPrepared();
    clearWaiting('unavailable', 'radio_budget_exhausted');
    stopPlayback('radio_budget_exhausted');
    announceBudget();
  }
  function deadline(call: QueuedReadback) {
    return (
      call.queuedAt + maxQueueAge / (call.priority === 'routine' ? speed : 1)
    );
  }
  function expireWaiting() {
    clearTimeout(queueTimer);
    const now = Date.now();
    for (const call of [...speechQueue]) {
      if (now >= deadline(call)) finish(call, 'expired', 'queue_timeout');
    }
    if (speechQueue.length)
      queueTimer = setTimeout(
        playNext,
        Math.min(...speechQueue.map(deadline)) - now,
      );
  }
  function setSpeed(n: number) {
    speed = Number.isFinite(n) ? Math.max(1, n) : 1;
    playNext();
  }
  function orderWaiting() {
    const replies = new Map<string, { rank: number; index: number }>();
    // A pilot reply can raise its pending controller call's priority.
    return speechQueue
      .map((call, index) => ({
        call,
        index,
        order: index,
        rank: priorityRank[call.priority],
      }))
      .reverse()
      .map((entry) => {
        const { cue } = entry.call;
        const aircraft = JSON.stringify([cue.scenario, cue.id]);
        const reply = replies.get(aircraft);
        if (cue.station === 'tower') {
          if (reply && reply.rank < entry.rank) {
            entry.rank = reply.rank;
            entry.order = reply.index;
          }
          replies.delete(aircraft);
        } else if (!reply || entry.rank <= reply.rank)
          replies.set(aircraft, entry);
        return entry;
      })
      .sort((a, b) => a.rank - b.rank || a.order - b.order || a.index - b.index)
      .map(({ call }) => call);
  }
  function dropSuperseded(cue: RadioCue) {
    const instruction = cue.radio ?? cue.action;
    if (instruction !== 'goAround' && instruction !== 'around') return;
    for (const call of [...speechQueue]) {
      if (call.cue.id !== cue.id || call.cue.scenario !== cue.scenario)
        continue;
      const pending = call.cue.radio ?? call.cue.action;
      if (pending === 'land' || pending === 'continue')
        finish(call, 'dropped', 'superseded_by_go_around');
    }
  }
  function say(
    cue: RadioCue,
    onSpeech?: QueuedReadback['onSpeech'],
    {
      measure = false,
      priority = 'normal',
      onState,
    }: RadioDeliveryOptions = {},
  ) {
    const key = !cue.dialogue && cue.id ? cueKey(cue) : null;
    const timing = measure && completing ? completing : null;
    if (timing) completing = null;
    const call: QueuedReadback = {
      cue,
      key,
      onSpeech,
      onState,
      timing,
      priority,
      queuedAt: Date.now(),
    };
    if (enabled === false || budgetExhausted) {
      const reason = budgetExhausted
        ? 'radio_budget_exhausted'
        : unavailableReason;
      finish(call, 'unavailable', reason);
      if (!budgetExhausted) onVoiceSource?.('unavailable', reason);
      return false;
    }
    if (
      key &&
      prepared?.key === key &&
      prepared.work &&
      !prepared.work.result?.failure
    ) {
      call.work = prepared.work;
      call.decoded = prepared.decoded;
      call.predictedAt = prepared.startedAt;
      call.matchedAt = performance.now();
      prepared = null;
      onMetric?.('prediction_used');
    }
    dropSuperseded(cue);
    speechQueue.push(call);
    onState?.('generating');
    expireWaiting();
    if (speechQueue.length > maxWaiting)
      finish(orderWaiting().at(-1), 'dropped', 'queue_full');
    playNext();
    return true;
  }
  function beginReadback(cue: RadioCue, key: string | null) {
    const controller = new AbortController();
    const work: ReadbackWork = { key, controller, users: 1 };
    const epoch = metricEpoch;
    pendingReadbacks.add(work);
    if (key) inFlight.set(key, work);
    work.timer = setTimeout(
      () => {
        controller.abort();
        completeReadback(work, cue, { failure: 'provider_timeout' });
      },
      cue.dialogue ? 14500 : 9500,
    );
    onMetric?.('radio_request');
    void requestReadback(cue, controller.signal, api, (headers) => {
      if (epoch === metricEpoch) onMetric?.('radio_response');
      recordUsage(responseUsage(headers), epoch);
    }).then(
      (result) => completeReadback(work, cue, result),
      () =>
        completeReadback(work, cue, { failure: 'provider_connection_failed' }),
    );
    return work;
  }
  function completeReadback(
    work: ReadbackWork,
    cue: RadioCue,
    result: ReadbackResult,
  ) {
    if (!pendingReadbacks.has(work)) return;
    retireWork(work);
    work.result = result;
    if (
      work.key &&
      !result.failure &&
      result.wav?.byteLength > 44 &&
      result.wav.byteLength <= 720000
    ) {
      voiceCache.set(work.key, { wav: result.wav, scenario: cue.scenario });
      if (voiceCache.size > 24)
        voiceCache.delete(voiceCache.keys().next().value);
    }
    if (result.failure === 'radio_budget_exhausted') {
      exhaustBudget();
      return;
    }
    const textOnly = cue.dialogue?.textOnly;
    const responseFailure =
      result.failure ??
      ((textOnly ? !result.replyText : !result.wav?.byteLength)
        ? 'playback_failed'
        : undefined);
    const calls = speechQueue.filter((call) => call.work === work);
    for (const call of calls) {
      if (responseFailure) finish(call, 'unavailable', responseFailure);
      else if (textOnly) finish(call, 'completed');
    }
    if (calls.length && responseFailure)
      onVoiceSource?.('unavailable', responseFailure);
    if (prepared?.work === work) decodePrediction(prepared);
    playNext();
  }
  function prepareReadback(call: QueuedReadback) {
    if (call.work) return;
    const cached = voiceCache.get(call.key);
    if (cached) {
      call.work = { key: call.key, users: 1, result: { wav: cached.wav } };
      onMetric?.('readback_cache_hit');
      return;
    }
    const pending = inFlight.get(call.key);
    if (pending) {
      call.work = pending;
      pending.users++;
      onMetric?.('readback_inflight_hit');
      return;
    }
    if (budgetExhausted) finish(call, 'unavailable', 'radio_budget_exhausted');
    else if (pendingReadbacks.size < 2)
      call.work = beginReadback(call.cue, call.key);
  }
  function decode(
    call: PreparedReadback,
    context: AudioContext,
    wav: ArrayBuffer,
  ) {
    const decoded: DecodeAttempt = (call.decoded = { context });
    const settle = (buffer?: AudioBuffer) => {
      decoded.buffer = buffer;
      decoded.failed = !buffer;
      decoded.retry = !buffer && context.state !== 'running';
      decoded.readyAt = performance.now();
      playNext();
    };
    try {
      void context.decodeAudioData(wav.slice(0)).then(settle, () => settle());
    } catch {
      settle();
    }
  }
  function decodePrediction(prediction: Prediction) {
    const context = vhf.context;
    const wav = prediction.work?.result?.wav;
    if (wav && context?.state === 'running') decode(prediction, context, wav);
  }
  function predict(t: Transmission, partial: string) {
    if (
      t.predicted ||
      !predictReadback ||
      budgetExhausted ||
      vhf.context?.state !== 'running'
    )
      return;
    if (
      !speculative &&
      ![...voiceCache.values()].some(
        ({ scenario }) => !t.scenario || t.scenario === scenario,
      )
    )
      return;
    let cue: RadioCue;
    try {
      cue = predictReadback(partial);
    } catch {
      return;
    }
    if (!cue?.id || cue.dialogue) return;
    const key = cueKey(cue),
      cached = voiceCache.get(key),
      pending = inFlight.get(key);
    if (!cached && !pending && (!speculative || pendingReadbacks.size >= 2))
      return;
    t.predicted = true;
    const prediction: Prediction = { key, startedAt: performance.now() };
    prepared = prediction;
    onMetric?.('prediction_attempt');
    if (cached) {
      prediction.work = { key, users: 1, result: { wav: cached.wav } };
      onMetric?.('readback_cache_hit');
      decodePrediction(prediction);
    } else if (pending) {
      prediction.work = pending;
      pending.users++;
      onMetric?.('readback_inflight_hit');
    } else {
      onMetric?.('prediction_paid');
      prediction.work = beginReadback(cue, key);
    }
  }
  function playNext() {
    expireWaiting();
    if (active || !speechQueue.length || !enabled) return;
    const context = vhf.context,
      running = context?.state === 'running',
      ordered = orderWaiting(),
      ready = running
        ? ordered
        : ordered.filter((call) => call.cue.dialogue?.textOnly);
    if (!running && ready.length !== ordered.length) waitingForAudio();
    for (const call of ready.slice(0, playing ? 1 : 2)) prepareReadback(call);
    const call = ready[0];
    if (playing || !running || !call || call.terminal) return;
    const result = call.work?.result;
    if (!result?.wav) return;
    if (call.decoded?.context !== context || call.decoded.retry)
      decode(call, context, result.wav);
    else if (call.decoded.failed) {
      if (voiceCache.get(call.key)?.wav === result.wav)
        voiceCache.delete(call.key);
      finish(call, 'unavailable', 'playback_failed');
      onVoiceSource?.('unavailable', 'playback_failed');
      playNext();
    } else if (call.decoded.buffer)
      play(call, context, call.decoded.buffer, result.replyText);
  }
  function play(
    call: QueuedReadback,
    context: AudioContext,
    buffer: AudioBuffer,
    replyText?: string,
  ) {
    const filtered = call.cue.station !== 'tower';
    const tempo = filtered ? pilotRadioTempo(call.cue.id) : DEFAULT_RADIO_TEMPO;
    const onSpeech = (audible: boolean) => {
      if (audible) {
        call.heard = true;
        if (call.timing) {
          const at = performance.now(),
            t = call.timing;
          call.timing = null;
          onTiming?.({
            totalMs: at - t.releasedAt,
            captureMs: t.uploadAt - t.releasedAt,
            transcribeMs: t.finalAt - t.uploadAt,
            firstTextMs:
              t.firstTextAt === null ? null : t.firstTextAt - t.uploadAt,
            postFinalMs: at - t.finalAt,
          });
        }
      }
      call.onSpeech?.(audible, audible ? replyText : undefined);
    };
    let audio: Playback['audio'], playable: AudioBuffer;
    try {
      playable = withRadioTempo(context, buffer, tempo);
      audio = vhf.play(playable, {
        filtered,
        onSpeech: call.onSpeech || call.timing ? onSpeech : undefined,
      });
    } catch {
      vhf.silence();
      finish(call, 'unavailable', 'playback_failed');
      onVoiceSource?.('unavailable', 'playback_failed');
      playNext();
      return;
    }
    speechQueue.splice(speechQueue.indexOf(call), 1);
    audioNotice = false;
    const playback: Playback = (playing = { call, audio, timer: 0 });
    playback.timer = setTimeout(
      () => {
        stopPlayback('playback_timeout');
        playNext();
      },
      5000 + Math.max(playable.duration * 1000, maxQueueAge),
    );
    void audio.done.then(() => {
      if (playing !== playback) return;
      clearTimeout(playback.timer);
      if (context.state === 'closed') {
        stopPlayback('audio_closed');
        playNext();
        return;
      }
      playback.timer = setTimeout(
        () => {
          playing = null;
          playNext();
        },
        filtered ? 112 : 45,
      );
      finish(call, 'completed');
    });
    if (call.predictedAt !== undefined) {
      const saved =
        Math.min(call.matchedAt, call.decoded.readyAt) - call.predictedAt;
      onMetric?.('prediction_saved_ms', Math.max(0, saved));
    }
    onVoiceSource?.('openai');
    playNext();
  }
  function checkRecording(blob, { cold = true } = {}) {
    if (
      !enabled ||
      budgetExhausted ||
      active ||
      !(blob instanceof Blob) ||
      !blob.size ||
      blob.size > 768000 ||
      !/^audio\/(?:webm|mp4)(?:;|$)/.test(blob.type)
    )
      return false;
    const t: Transmission = (active = {
      released: true,
      releasedAt: performance.now(),
      abort: new AbortController(),
      recording: Promise.resolve(blob),
    });
    silence('push_to_talk');
    if (cold) voiceCache.clear();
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
    resetShift,
    setSpeed,
    unlock,
    get supported() {
      return !!enabled && !budgetExhausted && capable;
    },
  };
}
