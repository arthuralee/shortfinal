import { decodeRoster } from '../../../radio/transcription-roster.ts';
import { parseCallsign, radioCarrierName } from '../../../aircraft/identity.ts';
import type { RadioMission as Mission } from '../../../scenarios/radio.ts';
import {
  sayCall,
  spokenTaxiway,
} from '../../../radio/phraseology/radio-performance.ts';
import { readLimited, type RadioUpload } from '../../radio-input.ts';
import type { PaidRadioRequest } from './request.ts';

export const transcribeModel = 'gpt-4o-transcribe';

export function towerVocabulary({ airport, fleet }: Mission, roster?: unknown) {
  // Older clients and the standalone mic check have no frequency snapshot.
  const ids = roster === undefined ? undefined : decodeRoster(roster);
  if (ids === null) return null;
  const calls = new Set<string>();
  for (const id of ids ?? []) {
    if (!Object.hasOwn(fleet, id)) return null;
    const { callsign } = fleet[id];
    calls.add(callsign + ' (' + sayCall(callsign) + ')');
  }
  const context = calls.size
    ? ' Callsigns on frequency, with example pronunciations: ' +
      [...calls].sort().join(', ') +
      '. Use these as spelling hints only. Other callsigns are possible. Preserve spoken numbers even when they differ from this list.'
    : '';

  const vocabulary = new Set([
    airport.city + ' Tower',
    airport.code + ' Tower',
    airport.city + ' Ground',
    airport.code + ' Ground',
    airport.departure,
    ...(airport.departureAliases ?? []),
    ...(ids ? [] : Object.values(fleet)).flatMap((flight) => {
      const call = parseCallsign(flight.callsign);
      return call.kind === 'airline' ? [radioCarrierName(call.carrier)] : [];
    }),
    ...Object.values(airport.directions).flatMap(({ routes }) =>
      Object.keys(routes?.exits ?? {}).map((exit) =>
        spokenTaxiway(exit.replace(/\d+$/, '')),
      ),
    ),
  ]);
  return (
    'English speech on a simulated U.S. airport tower or ground frequency. Vocabulary and spellings: ' +
    [...vocabulary].filter((word) => word && !/\d/.test(word)).join(', ') +
    ', Juliett, Papa, niner, runway, correction, hold short, taxi via, hold position, continue taxi, hold pushback, pushback approved, contact tower, line up and wait, clear to land, cleared for takeoff.' +
    context +
    ' Transcribe what was actually spoken. Airline flight numbers are sometimes spoken as two fast groups. Preserve both groups separately, with every digit and any zero, rather than merging number words into a different number. Preserve runway and taxiway numbers and any repeated taxiway names. Do not correct, add, or complete an uncertain number. Use English letters, digits and punctuation.'
  );
}

type TranscriptionResult = { text: string } | { code: 'invalid_transcript' };

export function transcribe(
  request: PaidRadioRequest,
  upload: RadioUpload,
  prompt: string,
  streaming: boolean,
) {
  const body = new FormData();
  body.set('file', upload.blob, upload.filename);
  body.set('model', transcribeModel);
  body.set('language', 'en');
  body.set('prompt', prompt);
  if (streaming) body.set('stream', 'true');
  return request<TranscriptionResult>(
    'transcription',
    body,
    8500,
    async (response, attempt) => {
      const data = JSON.parse(await readLimited(response, 8192));
      attempt.record(data?.usage, data?.duration);
      if (typeof data?.text !== 'string' || data.text.length > 600) {
        attempt.failed = true;
        return { code: 'invalid_transcript' };
      }
      return { text: data.text };
    },
    streaming,
  );
}
