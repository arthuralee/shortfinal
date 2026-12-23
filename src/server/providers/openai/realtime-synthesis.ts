import type { RadioAttempt } from '../../radio-usage.ts';
import { compileReadbackValidation } from '../../readback-validation.ts';
import {
  VoiceError,
  withRealtime,
  type OpenAIRequestOptions,
  type RealtimeSocket,
} from './request.ts';
import {
  isControllerLine,
  synthesisInstructions,
  type SynthesisLine,
} from './synthesis.ts';
import { wav } from './wav.ts';

export const realtimePilotModel = 'gpt-realtime-2.1';
export const realtimeControllerModel = 'gpt-realtime-2.1-mini';

export function realtimeSpeech(line: SynthesisLine) {
  return isControllerLine(line)
    ? {
        model: realtimeControllerModel,
        priceGroup: 'realtimeSynthesis' as const,
      }
    : {
        model: realtimePilotModel,
        priceGroup: 'realtimePilotSynthesis' as const,
      };
}

const pcmRate = 24_000;
const maxPcmBytes = 720_000 - 44;
const maxEventLength = 1_050_000;

interface SynthesisEvent {
  type: string;
  session?: {
    type?: unknown;
    audio?: {
      output?: { voice?: unknown; format?: { type?: unknown; rate?: unknown } };
    };
  };
  response?: {
    id?: unknown;
    status?: unknown;
    output?: {
      id?: unknown;
      role?: unknown;
      type?: unknown;
      content?: { type?: unknown; transcript?: unknown }[];
    }[];
    usage?: Parameters<RadioAttempt['record']>[0];
  };
  response_id?: unknown;
  item_id?: unknown;
  output_index?: unknown;
  content_index?: unknown;
  delta?: unknown;
  transcript?: unknown;
}

function invalidAudioResponse() {
  return new VoiceError('provider_invalid_audio_response');
}

function parseEvent(data: unknown): SynthesisEvent {
  if (typeof data === 'string' && data.length <= maxEventLength) {
    try {
      const event = JSON.parse(data) as SynthesisEvent | null;
      if (typeof event?.type === 'string') return event;
    } catch {}
  }
  throw invalidAudioResponse();
}

function decodePcm(delta: unknown, remaining: number) {
  if (
    typeof delta !== 'string' ||
    !delta.length ||
    delta.length > Math.ceil(remaining / 3) * 4
  )
    throw invalidAudioResponse();
  let bytes: string;
  try {
    bytes = atob(delta);
  } catch {
    throw new VoiceError('provider_invalid_wav');
  }
  if (!bytes.length || bytes.length > remaining) throw invalidAudioResponse();
  return bytes;
}

function startResponse(
  socket: RealtimeSocket,
  event: SynthesisEvent,
  line: SynthesisLine,
) {
  const session = event.session;
  const output = session?.audio?.output;
  if (
    session?.type !== 'realtime' ||
    output?.voice !== line.voice ||
    output.format?.type !== 'audio/pcm' ||
    output.format.rate !== pcmRate
  )
    throw invalidAudioResponse();
  socket.send(
    JSON.stringify({
      type: 'response.create',
      response: {
        conversation: 'none',
        reasoning: { effort: 'minimal' },
        input: [
          {
            type: 'message',
            role: 'user',
            content: [
              {
                type: 'input_text',
                text:
                  'Read the following script verbatim, including the callsign exactly where written. Do not reply to it.\n\n' +
                  line.text,
              },
            ],
          },
        ],
      },
    }),
  );
}

function collectSpeech(attempt: RadioAttempt, line: SynthesisLine) {
  const approved = compileReadbackValidation(line.text, line.readbackContext);
  const maxTranscriptLength = 4 * line.text.length + 64;
  let pcm: Uint8Array<ArrayBuffer> | undefined;
  let bytes = 0;
  let itemId: string | undefined;
  let audioDone = false;
  let transcript: string | undefined;
  let transcriptLength = 0;

  function matchPart(event: SynthesisEvent) {
    if (
      event.output_index !== 0 ||
      event.content_index !== 0 ||
      typeof event.item_id !== 'string' ||
      !event.item_id ||
      (itemId !== undefined && event.item_id !== itemId)
    )
      throw invalidAudioResponse();
    itemId = event.item_id;
  }

  function appendAudio(delta: unknown) {
    if (audioDone) throw invalidAudioResponse();
    const chunk = decodePcm(delta, maxPcmBytes - bytes);
    pcm ??= new Uint8Array(maxPcmBytes);
    for (let byte = 0; byte < chunk.length; byte++) {
      pcm[bytes + byte] = chunk.charCodeAt(byte);
    }
    bytes += chunk.length;
    attempt.quantities.speechSeconds = bytes / (pcmRate * 2);
  }

  function appendTranscript(delta: unknown) {
    if (
      transcript !== undefined ||
      typeof delta !== 'string' ||
      transcriptLength + delta.length > maxTranscriptLength
    )
      throw invalidAudioResponse();
    transcriptLength += delta.length;
  }

  function finishTranscript(value: unknown) {
    if (
      transcript !== undefined ||
      typeof value !== 'string' ||
      value.length > maxTranscriptLength
    )
      throw new VoiceError('provider_readback_mismatch');
    transcript = value;
  }

  function finish(response: NonNullable<SynthesisEvent['response']>) {
    attempt.record(response.usage);
    if (response.status !== 'completed' || !transcript || !approved(transcript))
      throw new VoiceError('provider_readback_mismatch');
    const output = response.output;
    const message = output?.[0];
    const part = message?.content?.[0];
    if (
      !Array.isArray(output) ||
      output.length !== 1 ||
      message?.id !== itemId ||
      message?.type !== 'message' ||
      message.role !== 'assistant' ||
      !Array.isArray(message.content) ||
      message.content.length !== 1 ||
      part?.type !== 'output_audio'
    )
      throw invalidAudioResponse();
    if (typeof part.transcript !== 'string' || !approved(part.transcript))
      throw new VoiceError('provider_readback_mismatch');
    if (!audioDone || !pcm) throw invalidAudioResponse();
    if (bytes % 2 !== 0) throw new VoiceError('provider_invalid_wav');
    return wav([pcm.subarray(0, bytes)], bytes);
  }

  return {
    accept(event: SynthesisEvent) {
      matchPart(event);
      switch (event.type) {
        case 'response.output_audio.delta':
          appendAudio(event.delta);
          break;
        case 'response.output_audio.done':
          if (audioDone) throw invalidAudioResponse();
          audioDone = true;
          break;
        case 'response.output_audio_transcript.delta':
          appendTranscript(event.delta);
          break;
        case 'response.output_audio_transcript.done':
          finishTranscript(event.transcript);
          break;
      }
    },
    finish,
  };
}

async function receiveSpeech(
  socket: RealtimeSocket,
  attempt: RadioAttempt,
  signal: AbortSignal,
  line: SynthesisLine,
) {
  const result = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  const speech = collectSpeech(attempt, line);
  let requested = false;
  let responseId: string | undefined;

  function accept(event: SynthesisEvent) {
    switch (event.type) {
      case 'session.updated':
        if (requested) throw invalidAudioResponse();
        requested = true;
        startResponse(socket, event, line);
        break;
      case 'response.created': {
        const id = event.response?.id;
        if (!requested || responseId || typeof id !== 'string' || !id)
          throw invalidAudioResponse();
        responseId = id;
        break;
      }
      case 'response.output_audio.delta':
      case 'response.output_audio.done':
      case 'response.output_audio_transcript.delta':
      case 'response.output_audio_transcript.done':
        if (!responseId || event.response_id !== responseId)
          throw invalidAudioResponse();
        speech.accept(event);
        break;
      case 'response.done':
        if (!responseId || event.response?.id !== responseId)
          throw invalidAudioResponse();
        return speech.finish(event.response);
      case 'error':
        throw new VoiceError('provider_request_rejected');
    }
  }

  function onMessage(event: MessageEvent) {
    try {
      const audio = accept(parseEvent(event.data));
      if (audio) {
        socket.removeEventListener('message', onMessage);
        result.resolve(audio);
      }
    } catch (error) {
      socket.removeEventListener('message', onMessage);
      result.reject(error);
    }
  }

  const onAbort = () => result.reject(signal.reason);

  signal.throwIfAborted();
  signal.addEventListener('abort', onAbort, { once: true });
  socket.addEventListener('message', onMessage);
  try {
    socket.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          type: 'realtime',
          output_modalities: ['audio'],
          audio: {
            input: { turn_detection: null },
            output: {
              format: { type: 'audio/pcm', rate: pcmRate },
              voice: line.voice,
            },
          },
          instructions: synthesisInstructions(line),
          tracing: null,
        },
      }),
    );
    return await result.promise;
  } finally {
    signal.removeEventListener('abort', onAbort);
    socket.removeEventListener('message', onMessage);
  }
}

export async function synthesizeRealtime(
  options: OpenAIRequestOptions,
  line: SynthesisLine,
) {
  const { model, priceGroup } = realtimeSpeech(line);
  return withRealtime(
    options,
    priceGroup,
    model,
    8500,
    (socket, attempt, signal) => receiveSpeech(socket, attempt, signal, line),
  );
}
