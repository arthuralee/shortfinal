import missions from '#content/radio';
import type { RadioAttempt } from '../../radio-usage.ts';
import {
  providerErrorCode,
  VoiceError,
  withRealtime,
  type OpenAIRequestOptions,
  type RealtimeSocket,
} from './request.ts';
import { towerVocabulary } from './transcription.ts';

export const liveTranscribeModel = 'gpt-live-transcribe';

const sampleRate = 24_000;
const bytesPerSecond = sampleRate * 2;
const maxTurnMs = 18_000;
const finalTimeoutMs = 8_500;
const maxAudioBytes = (maxTurnMs / 1_000) * bytesPerSecond;
const maxFrameBytes = bytesPerSecond / 5;
const minAudioBytes = bytesPerSecond / 10;
const maxFrames = maxTurnMs / 20;
const maxTextLength = 600;
const transcriptPrefix = 'conversation.item.input_audio_transcription.';

type Result = { type: 'final'; text: string } | { type: 'error'; code: string };
type AudioSink = (chunk?: ArrayBuffer) => void;
type ProviderUsage = Parameters<RadioAttempt['record']>[0];
type Item = {
  text: string;
  completion?: { text: unknown; usage?: ProviderUsage };
};

function message(
  data: unknown,
  limit: number,
): Record<string, unknown> | undefined {
  if (typeof data !== 'string' || data.length > limit) return;
  try {
    const value = JSON.parse(data);
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value;
  } catch {}
}

function upstreamCode(error: unknown) {
  const code = (error as { code?: unknown } | undefined)?.code;
  if (code === 'insufficient_quota') return 'provider_quota';
  if (code === 'rate_limit_exceeded') return 'provider_rate_limit';
  if (code === 'input_audio_buffer_commit_empty') return 'invalid_audio';
  return 'provider_request_rejected';
}

async function transcribeTurn(
  socket: RealtimeSocket,
  attempt: RadioAttempt,
  signal: AbortSignal,
  prompt: string,
  attachAudio: (write: AudioSink) => void,
  onPartial: (text: string) => void,
) {
  signal.throwIfAborted();
  const result = Promise.withResolvers<string>();
  let ready = false;
  let settled = false;
  let committed = false;
  let audioBytes = 0;
  let visibleItem: string | undefined;
  let committedItem: string | undefined;
  const items = new Map<string, Item>();

  function fail(error: unknown) {
    settled = true;
    result.reject(error);
  }

  function send(event: object) {
    socket.send(JSON.stringify(event));
  }

  function write(chunk?: ArrayBuffer) {
    if (settled || committed || signal.aborted) return;
    try {
      if (chunk) {
        send({
          type: 'input_audio_buffer.append',
          audio: btoa(String.fromCharCode(...new Uint8Array(chunk))),
        });
        audioBytes += chunk.byteLength;
      } else {
        committed = true;
        send({ type: 'input_audio_buffer.commit' });
      }
    } catch (error) {
      fail(error);
    }
  }

  function complete(completion: NonNullable<Item['completion']>) {
    attempt.record(completion.usage, audioBytes / bytesPerSecond);
    if (
      typeof completion.text !== 'string' ||
      completion.text.length > maxTextLength
    ) {
      fail(new VoiceError('invalid_transcript'));
      return;
    }
    settled = true;
    result.resolve(completion.text);
  }

  function confirmItem(id: string) {
    if (!committed || committedItem !== undefined) return;
    committedItem = id;
    const item = items.get(id);
    items.clear();
    if (visibleItem !== id && (visibleItem !== undefined || item?.text))
      onPartial(item?.text ?? '');
    visibleItem = id;
    if (item?.completion) complete(item.completion);
    else if (item) items.set(id, item);
  }

  function acceptTranscript(id: string, event: Record<string, unknown>) {
    if (event.content_index !== 0) return;
    const kind = event.type;
    if (
      kind !== transcriptPrefix + 'delta' &&
      (!committed ||
        (kind !== transcriptPrefix + 'completed' &&
          kind !== transcriptPrefix + 'failed'))
    )
      return;

    let item = items.get(id);
    if (!item) {
      if (items.size >= 4) return;
      item = { text: '' };
      items.set(id, item);
    }
    if (item.completion) return;
    if (kind === transcriptPrefix + 'delta') {
      const delta = event.delta;
      if (typeof delta !== 'string' || !delta) return;
      if (item.text.length + delta.length > maxTextLength) {
        fail(new VoiceError('invalid_transcript'));
        return;
      }
      item.text += delta;
      // A fresh session accepts one turn. Its partial item stays provisional
      // until OpenAI identifies the committed item.
      visibleItem ??= id;
      if (visibleItem === id) onPartial(item.text);
      return;
    }
    item.completion = {
      text:
        kind === transcriptPrefix + 'completed' ? event.transcript : undefined,
      usage: event.usage as ProviderUsage,
    };
    if (id === committedItem) complete(item.completion);
  }

  function receive({ data }: MessageEvent) {
    if (settled || signal.aborted) return;
    const event = message(data, 16_384);
    if (!event) {
      fail(new VoiceError('provider_invalid_response'));
      return;
    }
    if (event.type === 'error') {
      fail(new VoiceError(upstreamCode(event.error)));
      return;
    }
    if (event.type === 'session.updated' && !ready) {
      ready = true;
      attachAudio(write);
      return;
    }
    const id = event.item_id;
    if (
      !ready ||
      !audioBytes ||
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      (committedItem !== undefined && id !== committedItem)
    )
      return;
    if (event.type === 'input_audio_buffer.committed') confirmItem(id);
    else acceptTranscript(id, event);
  }

  const abort = () => fail(signal.reason);
  socket.addEventListener('message', receive);
  signal.addEventListener('abort', abort, { once: true });
  try {
    send({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: sampleRate },
            transcription: {
              model: liveTranscribeModel,
              languages: ['en'],
              delay: 'low',
              prompt,
            },
            turn_detection: null,
          },
        },
      },
    });
    return await result.promise;
  } finally {
    socket.removeEventListener('message', receive);
    signal.removeEventListener('abort', abort);
    if (audioBytes && attempt.quantities.micSeconds === undefined)
      attempt.record(undefined, audioBytes / bytesPerSecond);
  }
}

export function serveLiveTranscription(
  client: RealtimeSocket,
  options: OpenAIRequestOptions,
): void {
  client.binaryType = 'arraybuffer';
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, options.signal]);
  const queue: ArrayBuffer[] = [];
  let sink: AudioSink | undefined;
  let closed = false;
  let started = false;
  let committed = false;
  let audioBytes = 0;
  let frames = 0;
  let timer = setTimeout(() => fail('provider_timeout'), 60_000);

  function send(event: object) {
    if (client.readyState !== 1) return;
    try {
      client.send(JSON.stringify(event));
    } catch {
      disconnect();
    }
  }

  function close(event?: object) {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    queue.length = 0;
    sink = undefined;
    client.removeEventListener('message', receive);
    client.removeEventListener('close', disconnect);
    client.removeEventListener('error', disconnect);
    options.signal.removeEventListener('abort', disconnect);
    if (event) send(event);
    try {
      client.close();
    } catch {}
  }

  function disconnect() {
    close();
    controller.abort();
  }

  function fail(code: string) {
    if (started) controller.abort(new VoiceError(code));
    else close({ type: 'error', code });
  }

  function deadline(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => fail('provider_timeout'), ms);
  }

  function attachAudio(write: AudioSink) {
    sink = write;
    for (const chunk of queue) write(chunk);
    queue.length = 0;
    if (committed) write();
  }

  async function run(prompt: string) {
    let event: Result;
    try {
      const text = await withRealtime(
        { ...options, signal },
        'liveTranscription',
        liveTranscribeModel,
        maxTurnMs + finalTimeoutMs,
        (socket, attempt, attemptSignal) =>
          transcribeTurn(
            socket,
            attempt,
            attemptSignal,
            prompt,
            attachAudio,
            (text) => send({ type: 'partial', text }),
          ),
      );
      event = { type: 'final', text };
    } catch (error) {
      event = {
        type: 'error',
        code: providerErrorCode(signal.aborted ? signal.reason : error),
      };
    }
    const report = options.usage.headers()['X-Radio-Usage'];
    options.usage.log();
    close(report ? { ...event, usage: JSON.parse(report) } : event);
  }

  function receive({ data }: MessageEvent) {
    if (closed || signal.aborted) return;
    if (committed) {
      fail('invalid_live_transcription');
      return;
    }
    if (data instanceof ArrayBuffer) {
      if (!started || !data.byteLength || data.byteLength % 2) {
        fail('invalid_audio');
        return;
      }
      audioBytes += data.byteLength;
      if (
        data.byteLength > maxFrameBytes ||
        audioBytes > maxAudioBytes ||
        ++frames > maxFrames
      ) {
        fail('audio_too_large');
        return;
      }
      if (sink) sink(data);
      else queue.push(data);
      return;
    }

    const event = message(data, started ? 1_024 : 8_192);
    if (!started && event?.type === 'start') {
      const mission =
        typeof event.scenario === 'string' && missions.get(event.scenario);
      if (!mission) {
        fail('invalid_scenario');
        return;
      }
      const prompt = towerVocabulary(mission, event.roster);
      if (!prompt) {
        fail('invalid_roster');
        return;
      }
      started = true;
      deadline(maxTurnMs);
      void run(prompt);
      return;
    }
    if (started && event?.type === 'commit') {
      if (audioBytes < minAudioBytes) {
        fail('invalid_audio');
        return;
      }
      committed = true;
      deadline(finalTimeoutMs);
      sink?.();
      return;
    }
    fail('invalid_live_transcription');
  }

  client.addEventListener('message', receive);
  client.addEventListener('close', disconnect);
  client.addEventListener('error', disconnect);
  options.signal.addEventListener('abort', disconnect, { once: true });
  if (options.signal.aborted) disconnect();
}
