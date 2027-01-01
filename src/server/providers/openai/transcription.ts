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

// Realtime rejects the entire session above 1,024 characters. Keep the
// same hints on upload retries, and never cut a list between similar calls.
const promptLimit = 1024;
const instruction =
  'Transcribe US ATC verbatim in English from the first word. Keep callsigns, every digit, zero and repeated taxiway as spoken. Never fill in missing words or correct numbers.';
const phraseology =
  'Juliett, Papa, niner, runway, correction, hold short, taxi via, hold position, continue taxi, hold pushback, pushback approved, contact tower, line up and wait, cleared to land, cleared for takeoff';

function stationWords({ airport, fleet }: Pick<Mission, 'airport' | 'fleet'>) {
  const vocabulary = new Set([
    airport.city + ' Tower',
    airport.code + ' Tower',
    airport.city + ' Ground',
    airport.code + ' Ground',
    airport.departure,
    ...(airport.departureAliases ?? []),
    ...Object.values(fleet).flatMap((flight) => {
      const call = parseCallsign(flight.callsign);
      return call.kind === 'airline' ? [radioCarrierName(call.carrier)] : [];
    }),
    ...Object.values(airport.directions).flatMap(({ routes }) =>
      Object.keys(routes?.exits ?? {}).map((exit) =>
        spokenTaxiway(exit.replace(/\d+$/, '')),
      ),
    ),
  ]);
  return [...vocabulary].filter((word) => word && !/\d/.test(word)).join(', ');
}

function compactCalls(calls: string[]) {
  const groups = new Map<string, string[]>();
  for (const name of calls) {
    const call = parseCallsign(name);
    if (call.kind === 'registration') {
      groups.set(name, []);
      continue;
    }
    const carrier = radioCarrierName(call.carrier);
    const numbers = groups.get(carrier) ?? [];
    numbers.push(call.digits + call.suffix);
    groups.set(carrier, numbers);
  }
  return Array.from(groups, ([name, numbers]) =>
    numbers.length ? name + ' ' + numbers.join(', ') : name,
  ).join('; ');
}

function callsignHints(calls: string[]) {
  if (!calls.length) return '';
  const label = ' Possible callsigns (others may be heard): ';
  const spoken = calls.map(sayCall);
  const full = calls.map((call, i) => call + ' (' + spoken[i] + ')').join(', ');
  for (const forms of [full, spoken.join(', '), compactCalls(calls)]) {
    const hint = label + forms + '.';
    if (instruction.length + hint.length <= promptLimit) return hint;
  }
  return '';
}

export function towerVocabulary({ airport, fleet }: Mission, roster?: unknown) {
  // Older clients and the standalone mic check have no frequency snapshot.
  const ids = roster === undefined ? undefined : decodeRoster(roster);
  if (ids === null) return null;
  const calls = new Set<string>();
  for (const id of ids ?? []) {
    if (!Object.hasOwn(fleet, id)) return null;
    calls.add(fleet[id].callsign);
  }
  let prompt = instruction + callsignHints([...calls].sort());
  const words = stationWords({ airport, fleet: ids ? {} : fleet });
  for (const detail of [
    words,
    'Flight numbers may be spoken in two fast groups. Preserve both groups, including leading zeros',
    phraseology,
  ]) {
    if (detail && prompt.length + detail.length + 2 <= promptLimit)
      prompt += ' ' + detail + '.';
  }
  return prompt;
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
