import type { ShiftEvent } from '../../simulation/types.ts';
import { radioFailure } from '../http.ts';
import type { RadioCue } from '../types.ts';

export interface ReadbackResult {
  wav?: ArrayBuffer;
  failure?: string;
  replyText?: string;
}

export function readbackCue(scenario: string, e: ShiftEvent): RadioCue {
  return {
    scenario,
    id: e.id ?? '',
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
  if (!response.ok) return { failure: await radioFailure(response) };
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
