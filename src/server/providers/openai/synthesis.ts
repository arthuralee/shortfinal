import { parseCallsign } from '../../../aircraft/identity.ts';
import { readLimited } from '../../radio-input.ts';
import {
  compileReadbackValidation,
  type ReadbackContext,
} from '../../readback-validation.ts';
import { VoiceError, type PaidRadioRequest } from './request.ts';
import { wav, wavPcm } from './wav.ts';

export const speakModel = 'gpt-audio-1.5';

export interface SynthesisLine {
  voice: string;
  text: string;
  direction: string;
  station?: string;
  crew?: string;
  readbackContext: ReadbackContext;
}

export function isControllerLine(line: SynthesisLine) {
  return line.station === 'tower' || line.station === 'ground';
}

export function synthesisInstructions(line: SynthesisLine) {
  const controller = isControllerLine(line);
  return [
    `Perform one ${controller ? line.station + ' controller' : 'pilot'} radio transmission for a fictional aviation game.`,
    'Read the supplied words exactly once, in order. The flight number is already written in its intended groups: do not regroup or spell it out. Do not add words or describe your delivery.',
    controller
      ? 'Use a level, restrained working radio voice, not an actor or announcer. Keep pitch in a narrow range and pace even. No dramatic rises, sing-song cadence, drawled vowels, or theatrical pauses.'
      : 'Sound like a pilot on a busy frequency. Use a dry, almost monotone voice. Keep pitch in a narrow range. Give just the key detail, such as the runway side, a slight lift, then settle back to level.',
    'Start the first word immediately and stop as soon as the last word ends.',
    controller
      ? 'Give one connected transmission at a steady conversational pace.'
      : 'Speak a little faster than conversation, in one continuous breath. Keep one unbroken rhythm through the runway, clearance and callsign in the order written. Use normal word spacing at every phrase boundary, with no extra beat or hesitation. Keep every digit distinct at the same brisk pace.',
    'No deliberate pause before or after the callsign or between a clearance and its runway.',
    ...(!controller &&
    parseCallsign(line.readbackContext.callsign).kind === 'airline'
      ? [
          'Treat the airline name and flight number as a single spoken unit. Carry the pitch and momentum directly from the airline name into the first number, without a pause or pitch reset.',
        ]
      : []),
    controller
      ? 'Keep each word and digit crisp, not rushed.'
      : 'Keep consonants crisp and vowels short.',
    ...(!controller && line.crew ? [line.crew] : []),
    'Delivery: ' + line.direction,
  ].join(' ');
}

export function synthesize(request: PaidRadioRequest, line: SynthesisLine) {
  const body = JSON.stringify({
    model: speakModel,
    store: false,
    modalities: ['text', 'audio'],
    audio: { voice: line.voice, format: 'wav' },
    messages: [
      {
        role: 'system',
        content: synthesisInstructions(line),
      },
      { role: 'user', content: line.text },
    ],
  });
  return request('synthesis', body, 8500, async (response, attempt) => {
    let data;
    try {
      data = JSON.parse(await readLimited(response, 1_050_000));
    } catch {
      throw new VoiceError('provider_invalid_audio_response');
    }
    attempt.record(data?.usage);
    const choice = data?.choices?.[0];
    const a = choice?.message?.audio;
    let pcm: Uint8Array | undefined;
    const hasAudio = typeof a?.data === 'string' && a.data.length <= 960000;
    if (hasAudio) {
      try {
        pcm = wavPcm(Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0)));
        attempt.quantities.speechSeconds = pcm.length / 48000;
      } catch {}
    }
    if (
      choice?.finish_reason !== 'stop' ||
      typeof a?.transcript !== 'string' ||
      !compileReadbackValidation(line.text, line.readbackContext)(a.transcript)
    ) {
      throw new VoiceError('provider_readback_mismatch');
    }
    if (!hasAudio) throw new VoiceError('provider_invalid_audio_response');
    if (!pcm) throw new VoiceError('provider_invalid_wav');
    return wav([pcm], pcm.length);
  });
}
