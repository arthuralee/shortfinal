import { ARR, DEP, AIRLINE_ARRIVAL, OPS } from './layout.ts';
import {
  pilotDelivery,
  pilotPhrases as sharedPhrases,
  renderPilotPhrase,
  type PilotPhrase,
} from '../../radio/phraseology/pilot-radio.ts';
import { pilotCuePayload } from '../../radio/phraseology/pilot-cue.ts';

const air = [DEP, ARR, 'DELTA 639', AIRLINE_ARRIVAL];
const fleet = [...air, OPS];
export const legacyRadio = (id: string, scenario?: string) =>
  scenario === undefined && fleet.includes(id);

const anc =
  'https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=.PDF&FileName=ATC%203%20-%20Attachment%201%20-%20ATC%20Transcripts-Redacted.PDF&ID=40382822#page=5';
const line = (
  template: PilotPhrase['template'],
  locator: string,
): PilotPhrase => ({
  template,
  source: { url: anc, locator, transcription: 'human' },
  category: 'normal',
});
const demoPhrases: Record<string, PilotPhrase> = {
  requestCross: line(
    (c, runway) =>
      'Tower, ' + c + ', request clearance to cross ' + runway + ' at Charlie.',
    'Anchorage PDF page 5, A10 vehicle crossing request',
  ),
  crossClear: line(
    (c, runway) => 'Tower, ' + c + ', clear of ' + runway + '.',
    'Anchorage PDF page 5, A10 reports runway clear',
  ),
  readyTaxi: line(
    (c, runway) => 'Ground, ' + c + ', ready for taxi.',
    'Anchorage PDF page 5, CAL011 pilot ready for taxi',
  ),
};

const voices = {
  visual: [ARR, AIRLINE_ARRIVAL],
  hold: fleet,
  lineup: air,
  takeoff: air,
  land: [ARR, AIRLINE_ARRIVAL],
  confirmLand: [ARR, AIRLINE_ARRIVAL],
  goAround: [ARR, AIRLINE_ARRIVAL],
  requestCross: [OPS],
  cross: [OPS],
  crossClear: [OPS],
  sight: [ARR, AIRLINE_ARRIVAL],
  readyTaxi: air,
  ground: [ARR, AIRLINE_ARRIVAL],
  departure: air,
  again: air,
};
export const pilotPhrases: Readonly<
  Record<string, PilotPhrase & { voices: readonly string[] }>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(voices).map(([key, eligible]) => [
      key,
      Object.freeze({
        ...(demoPhrases[key] ?? sharedPhrases[key]),
        voices: Object.freeze([...eligible]),
      }),
    ]),
  ),
);

export function pilotMessage(id: string, key?: string, cause?: string) {
  if (!key || !Object.hasOwn(pilotPhrases, key)) return null;
  const phrase = pilotPhrases[key];
  if (!phrase.voices.includes(id)) return null;
  const event = renderPilotPhrase(phrase, id, key, cause, id, '27', 'Tower');
  if (!event) return null;
  const { rwy, ...legacyEvent } = event;
  return legacyEvent;
}

export function pilotCue(payload: unknown) {
  const cue = pilotCuePayload(payload);
  if (
    !cue ||
    !legacyRadio(cue.id, cue.scenario) ||
    cue.rwy !== undefined ||
    cue.holdRunway !== undefined
  )
    return null;
  const event = pilotMessage(cue.id, cue.radio, cue.cause);
  if (!event) return null;
  const style = ['requestCross', 'readyTaxi'].includes(event.radio)
    ? 'checkIn'
    : undefined;
  return pilotDelivery(event, event.id, fleet.indexOf(event.id), style);
}
