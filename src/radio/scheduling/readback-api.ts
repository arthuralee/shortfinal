import type { ShiftEvent } from '../../simulation/types.ts';
import { validAdvisories } from '../advisories.ts';
import { radioFailure } from '../http.ts';
import type { RadioCue } from '../types.ts';
import { readReadbackPcm, type ReadbackPcm } from './readback-pcm.ts';

export interface ReadbackResult {
  wav?: ArrayBuffer;
  pcm?: ReadbackPcm;
  failure?: string;
  replyText?: string;
  instruction?: string;
  advisories?: string[];
}

function commandResult({
  instruction,
  advisories = [],
  ...other
}: {
  instruction?: unknown;
  advisories?: unknown;
}): ReadbackResult {
  if (
    Object.keys(other).length ||
    typeof instruction !== 'string' ||
    !instruction.trim() ||
    instruction.length > 240 ||
    !validAdvisories(advisories)
  )
    return { failure: 'invalid_reply' };
  return advisories.length ? { instruction, advisories } : { instruction };
}

export function readbackCue(scenario: string, e: ShiftEvent): RadioCue {
  return {
    scenario,
    id: e.id ?? '',
    radio: e.radio,
    ...(e.exitRefusal ? { exitRefusal: e.exitRefusal } : {}),
    ...(e.repeated ? { repeated: true } : {}),
    ...(e.position ? { position: e.position } : {}),
    ...(e.actions ? { actions: e.actions } : {}),
    ...(e.phrasing ? { phrasing: e.phrasing } : {}),
    ...(e.destination ? { destination: e.destination } : {}),
    ...(e.trafficId ? { trafficId: e.trafficId } : {}),
    ...(e.yieldAt ? { yieldAt: e.yieldAt } : {}),
    ...(e.departureEntry ? { departureEntry: e.departureEntry } : {}),
    ...(e.rwy ? { rwy: e.rwy } : {}),
    ...(e.holdRunway ? { holdRunway: e.holdRunway } : {}),
    ...(e.crossingRunways ? { crossingRunways: e.crossingRunways } : {}),
    ...(e.cause ? { cause: e.cause } : {}),
  };
}
export async function requestReadback(
  cue: RadioCue,
  signal: AbortSignal,
  api = './api/radio',
  onResponse?: (headers: Headers) => void,
  onPcm?: (pcm: ReadbackPcm) => void,
): Promise<ReadbackResult> {
  const progressive = !cue.dialogue && onPcm;
  const response = await fetch(api + (cue.dialogue ? '/reply' : '/readback'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(progressive ? { Accept: 'audio/pcm, audio/wav' } : {}),
    },
    body: JSON.stringify(cue),
    signal,
  });
  onResponse?.(response.headers);
  if (!response.ok) return { failure: await radioFailure(response) };
  const contentType = response.headers.get('content-type');
  if (
    progressive &&
    contentType?.split(';', 1)[0].trim().toLowerCase() === 'audio/pcm'
  ) {
    const pcm = await readReadbackPcm(response, signal, progressive);
    return pcm ? { pcm } : { failure: 'playback_failed' };
  }
  if (cue.dialogue && contentType?.includes('application/json')) {
    const result = await response.json();
    if (
      result &&
      (Object.hasOwn(result, 'instruction') ||
        Object.hasOwn(result, 'advisories'))
    )
      return commandResult(result);
    return { replyText: result.text, failure: result.code };
  }
  return {
    wav: await response.arrayBuffer(),
    replyText: cue.dialogue
      ? decodeURIComponent(response.headers.get('X-Pilot-Reply') ?? '')
      : undefined,
  };
}
