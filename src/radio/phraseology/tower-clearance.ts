import { towerCanAddress } from '../../simulation/commands/authority.ts';
import type { Aircraft, ParsedClearance } from '../../simulation/types.ts';
import { isConfirmation, operationalInstruction } from './instruction.ts';
import { normalizeRadioCourtesy } from './courtesy.ts';
import {
  RADIO_DIGITS as N,
  radioCallPattern,
  taxiwayId,
  taxiwayPattern,
  unknownCallsign,
} from './radio-performance.ts';
import { runwayId, runwayLexeme } from './runways.ts';
import { leadingExitLocation } from './surface-clearance.ts';
import {
  onFinal,
  separateIntersectionReport,
  validIntersectionAction,
} from './intersection-traffic.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import { towerPace, validCommandPace } from './pace.ts';
export { sayCall } from './radio-performance.ts';
export function mostlyNonLatin(text: string) {
  const letters = text.match(/\p{L}/gu) || [];
  return (
    letters.length > 0 &&
    letters.filter((x) => !/\p{Script=Latin}/u.test(x)).length >
      letters.length / 3
  );
}

// Wake designators belong only to the addressed flight. A trailing
// "heavy" in a traffic report must stay with the described aircraft.
function normalizeWake(text: string, planes: Planes) {
  if (!/\b(?:heavy|super)\b/i.test(text)) return text;
  for (const [id, p] of Object.entries(planes)) {
    if (!towerCanAddress(p)) continue;
    const wake = p.motion.perf.wake;
    if (wake !== 'H' && wake !== 'J') continue;
    const call = radioCallPattern(p.callsign ?? id);
    for (const hit of text.matchAll(call)) {
      const end = hit.index + hit[0].length;
      const suffix = /^[ ,]+(heavy|super)\b(?![ ,]+(?:heavy|super)\b)/i.exec(
        text.slice(end),
      );
      if (suffix?.[1].toLowerCase() !== (wake === 'H' ? 'heavy' : 'super'))
        continue;
      const rest = text.slice(end + suffix[0].length);
      const candidate = text.slice(0, end) + rest;
      // Removing "Heavy" must not join a following letter or digit to
      // the flight number and retarget a different live callsign.
      if (!hit.index)
        return call.exec(cleanInstruction(candidate))?.index === 0
          ? candidate
          : text;
      if (/^[ ,.;:!]*$/.test(rest)) return candidate;
    }
  }
  return text;
}
// The transcription service can render grouped digits with literal hyphens.
// Treat the local station as a salutation before or just after the callsign,
// never as arbitrary filler inside the command or a contact instruction.
export function normalizeTowerAddress(
  raw: string,
  planes: Planes,
  airport?: string[],
) {
  const callsigns = Object.entries(planes).map(([id, p]) => p.callsign ?? id);
  const normalize = (text: string) => normalizeRadioCourtesy(text, callsigns);
  const text = normalizeWake(
    normalize(
      raw
        .replace(/[-‐‑‒–—−]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    ),
    planes,
  );
  const name = airport?.length ? '(?:(?:' + airport.join('|') + ') )?' : '';
  const station = new RegExp(
    '^' + name + 'tower(?=$|[ ,.;:])(?:[ ,.;:]*)',
    'i',
  );
  const leading = text.match(station);
  if (leading)
    return normalizeWake(normalize(text.slice(leading[0].length)), planes);
  for (const id of Object.keys(planes)) {
    if (!towerCanAddress(planes[id])) continue;
    const call = radioCallPattern(planes[id].callsign ?? id).exec(text);
    if (call?.index !== 0) continue;
    const rest = text.slice(call[0].length).replace(/^[ ,.;:]+/, '');
    const addressed = rest.match(station);
    if (addressed)
      return call[0] + ' ' + normalize(rest.slice(addressed[0].length));
  }
  return text;
}
// Resolve a spoken correction before interpreting the clearance.
// A replacement is a fresh instruction, not a command appended to the old one.
const towerCorrectionStart =
  /^(?:cross|hold|exit|vacate|turn (?:off|left|right)|contact|switch to|go over to|go around|continue|runway|rwy|clear(?:ed)?|line up|cancel|disregard|expedite|keep|minimum delay)\b/i;

export function resolveRadioCorrection(
  raw: string,
  planes: Planes,
): { text: string; error?: never } | { text?: never; error: string } {
  const marker = /\b(?:correction|make that)\b/gi,
    marks = [...raw.matchAll(marker)];
  if (!marks.length) return { text: raw };
  const last = marks[marks.length - 1];
  const callsigns = Object.entries(planes).map(([id, p]) => p.callsign ?? id);
  const before = normalizeRadioCourtesy(
      raw.slice(0, last.index).trim(),
      callsigns,
    ),
    after = normalizeRadioCourtesy(
      raw.slice(last.index + last[0].length).replace(/^[,.;:\s-]+/, ''),
      callsigns,
    );
  const error = 'Say again the corrected instruction and callsign.';
  if (!after || /\b(?:not|no)\s*[,;:]?\s*$/i.test(before)) return { error };
  const addresses = (part: string) => {
    const words = part
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Object.keys(planes)
      .filter((id) => towerCanAddress(planes[id]))
      .flatMap((id) =>
        [...words.matchAll(radioCallPattern(planes[id].callsign ?? id))].map(
          (hit) => ({
            id,
            start: hit.index === 0,
            end: hit.index + hit[0].length === words.length,
            // A matching wake suffix was already normalized. Do not
            // inherit an address that still has a conflicting suffix.
            wrongWake: /^ (?:heavy|super)\b/.test(
              words.slice(hit.index + hit[0].length),
            ),
          }),
        ),
      );
  };
  const explicit = addresses(after);
  if (explicit.some((x) => x.start || x.end)) return { text: after };
  // An omitted callsign is inherited only from a clearly addressed turn.
  // Require the replacement to start with an instruction, not another (unknown) address.
  if (
    explicit.length ||
    !(
      towerCorrectionStart.test(after) ||
      leadingExitLocation.test(cleanInstruction(after))
    )
  )
    return { error };
  const previous = addresses(before),
    first = previous.find((x) => x.start);
  if (!first || previous.some((x) => x.wrongWake || x.id !== first.id))
    return { error };
  return { text: (planes[first.id].callsign ?? first.id) + ' ' + after };
}

export function radioAddress(raw: string, planes: Planes) {
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const ids = Object.entries(planes)
    .filter(([, p]) => towerCanAddress(p))
    .filter(([id, plane]) =>
      [...words.matchAll(radioCallPattern(plane.callsign ?? id))].some(
        (hit) => hit.index === 0 || hit.index + hit[0].length === words.length,
      ),
    );
  return ids.length === 1 ? ids[0][0] : undefined;
}

type Planes = Record<
  string,
  Pick<
    Aircraft,
    | 'callsign'
    | 'phase'
    | 'controller'
    | 'motion'
    | 'groundHandoff'
    | 'nextCrossingRunway'
    | 'departureEntry'
  >
>;

function cleanInstruction(raw: string) {
  return raw
    .toLowerCase()
    .replace(/(\d{3})\.(\d{1,3})\b/g, '$1 point $2')
    .replace(/[^a-z0-9 ?？]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchRadioCallsigns(s: string, planes: Planes) {
  const matches = Object.entries(planes)
    .filter(([, p]) => towerCanAddress(p))
    .flatMap(([id, p]) =>
      [...s.matchAll(radioCallPattern(p.callsign ?? id))].map((hit) => ({
        id,
        hit,
      })),
    )
    .sort((a, b) => a.hit.index - b.hit.index);
  return { s, matches };
}
function commandNumbers(s: string) {
  const digitAliases: Record<string, string> = {
    niner: '9',
    fife: '5',
    tree: '3',
    too: '2',
    won: '1',
  };
  return s
    .split(' ')
    .map((w) => {
      const i = N.indexOf(w);
      return i >= 0 ? String(i) : (digitAliases[w] ?? w);
    })
    .join(' ')
    .replace(/(?<=\d) (?=\d)/g, '');
}

function removeCallsigns(
  s: string,
  matches: ReturnType<typeof matchRadioCallsigns>['matches'],
) {
  for (const { hit } of matches.toReversed())
    s = s.slice(0, hit.index) + ' ' + s.slice(hit.index + hit[0].length);
  return s.replace(/\s+/g, ' ').trim();
}

const runwayQualifier = '(?:runway|rwy) *' + runwayLexeme;
const entryQualifier = new RegExp(
  '\\b(?<runway>' + runwayQualifier + ') at (?<entry>' + taxiwayPattern + ')',
);
const windReport =
  '(?:wind(?: is)?|winds(?: are)?) (?:calm|(?:[0-9]{3}|variable) at [0-9]{1,2}(?: (?:gusts?|gusting) [0-9]{1,2})?(?: knots)?)';
// After commandNumbers, "triple seven" is "triple 7". Keep the type and
// position bounded so a report cannot swallow a callsign or restriction.
const aircraftType =
  '(?:(?:boeing|airbus) )?(?:(?:[ab] ?)?[0-9]{3}|triple 7|[37] (?:twenty|thirty|forty|fifty|sixty|seventy|eighty)(?: [0-9])?)(?: heavy)?';
// In "the parallel, runway zero one left", the numbered runway starts
// the clearance even when transcription omits the comma.
const parallel = `(?:the )?parallel(?: (?!${runwayQualifier})runway)?`;
const direction =
  '(?:to )?(?:the )?(?:north|south|(?:north ?|south ?)?(?:east|west))';
const departure = `(?:departing ${direction}|(?:departing(?: on)?|departure on) ${parallel})`;
const position = '(?:' + departure + '|' + onFinal + ')';
const trafficDirection = `(?:lands|landing|departs?|will (?:land|depart)) ${direction}`;
const trafficReport = `traffic (?:${aircraftType} )?(?:(?:is|s) )?(?:${position}|${trafficDirection})`;
const wakeReport = `caution wake turbulence(?: (?:${aircraftType} (?:is )?${position}|${departure}))?`;
const advisory = '(?:' + trafficReport + '|' + wakeReport + ')';
const qualifier = '(?:' + runwayQualifier + '|' + windReport + ')';
// A runway mentioned after a trailing traffic report could belong to the
// other aircraft. Never use it to complete the player's clearance.
const qualifiedCommand = new RegExp(
  `^(?:(?:${qualifier}|${advisory}) )*(?<instruction>.+?)(?: ${qualifier})*(?: ${advisory})*$`,
);
const runwayMention = new RegExp('\\b' + runwayQualifier, 'g');
const towerCommands: [RegExp, string][] = [
  [/^expedite crossing(?: (?:the )?runway)?$/, 'expediteCrossing'],
  [/^expedite vacating(?: (?:the )?runway)?$/, 'expediteVacating'],
  [/^keep (?:your )?speed up$/, 'keepSpeedUp'],
  [/^minimum delay(?: on(?: (?:the )?runway)?)?$/, 'minimumRunwayDelay'],
  [/^go around(?: go around)?$/, 'around'],
  [/^continue(?: approach)?$/, 'continue'],
  [/^clear(?:ed)?(?: for| to)? take ?off$/, 'takeoff'],
  [/^clear(?:ed)?(?: to| for)? land$/, 'land'],
  [/^line up and wait$/, 'lineup'],
  [/^cancel take ?off clearance$/, 'cancelTakeoff'],
  [/^disregard last transmission$/, 'disregard'],
  [
    /^(?:contact|switch to) departures?(?: (?:on )?[0-9]{3} (?:point|decimal) [0-9]{1,3})?$/,
    'handoff',
  ],
];

function towerInstruction(command: string) {
  command = operationalInstruction(command);
  const { words, pace } = towerPace(command);
  const location = words.match(entryQualifier)?.groups;
  const entry = location && taxiwayId(location.entry);
  const qualified = location
    ? words.replace(entryQualifier, location.runway)
    : words;
  const body = qualified.match(qualifiedCommand)?.groups?.instruction ?? '';
  if (/^clear(?:ed)? for immediate take ?off$/.test(body) && !pace)
    return { body, entry, action: 'takeoff', pace: 'immediate' as const };
  const action = towerCommands.find(([pattern]) => pattern.test(body))?.[1];
  return {
    entry,
    body,
    pace,
    action:
      action &&
      validCommandPace(action, pace) &&
      (action !== 'disregard' || command === body)
        ? action
        : undefined,
  };
}

function validEntry(
  plane: Aircraft,
  { entry, body, action }: ReturnType<typeof towerInstruction>,
) {
  return (
    !entry ||
    (entry === plane.departureEntry &&
      !/\bat\b/.test(body) &&
      (!action || action === 'lineup' || action === 'takeoff'))
  );
}

export function parseTowerClearance(
  raw: string,
  planes: Record<string, Aircraft>,
  mission: RadioMission,
  departureFrequency?: string,
): ParsedClearance {
  if (mostlyNonLatin(raw))
    return {
      error: 'Say again. The transmission was not clear enough to read.',
    };

  const { s, matches } = matchRadioCallsigns(cleanInstruction(raw), planes);
  if (!matches.length) return unknownCallsign(raw);
  if (new Set(matches.map((m) => m.id)).size > 1)
    return { error: 'Say again. More than one callsign was heard.' };
  const [{ id }] = matches;
  if (
    matches.some(
      ({ hit }) => hit.index !== 0 && hit.index + hit[0].length !== s.length,
    )
  )
    return {
      id,
      error: 'Say again with the callsign at either end.',
      dialogue: true,
    };
  const words = commandNumbers(removeCallsigns(s, matches));
  const command = separateIntersectionReport(
    words,
    mission,
    planes[id],
    planes,
  );
  if (command === undefined)
    return { id, error: 'Say again the intersecting traffic and clearance.' };
  const instruction = towerInstruction(command);
  const { entry, body, action, pace } = instruction;
  if (words !== command && !validIntersectionAction(planes[id], action))
    return { id, error: 'Say again the intersecting traffic and clearance.' };
  if (!validEntry(planes[id], instruction))
    return { id, error: 'Say again the departure entry.' };
  if (!action) {
    if (/\b(?:runway|rwy) *(?:\d{3,}|$)/.test(command))
      return { id, error: 'Say again the runway.' };
    return {
      id,
      error: 'Say again. That instruction or combination is not supported.',
      dialogue: true,
    };
  }
  if (action === 'handoff') {
    const frequency = body.match(/(\d{3}) (?:point|decimal) (\d{1,3})$/);
    if (
      frequency &&
      (!departureFrequency ||
        Number(frequency[1] + '.' + frequency[2]) !==
          Number(departureFrequency))
    )
      return { id, error: 'Say again departure frequency.' };
  }
  const runways = [
    ...new Set([...command.matchAll(runwayMention)].map(runwayId)),
  ];
  if (runways.length > 1)
    return {
      id,
      error: 'Say again which runway: ' + runways.join(' or ') + '.',
    };
  return {
    id,
    action,
    ...(runways.length ? { runway: runways[0] } : {}),
    ...(entry ? { departureEntry: entry } : {}),
    ...(pace ? { pace } : {}),
  };
}

// A following phonetic letter normally extends an airline callsign. Isolate
// the offered taxiway only when the entire remaining address matches.
function exitApproval(words: string, planes: Planes) {
  if (!words.endsWith(' approved')) return;
  const choices = [];
  const before = words.slice(0, -' approved'.length);
  for (const split of before.matchAll(/ /g)) {
    const address = before.slice(0, split.index);
    const exit = taxiwayId(
      commandNumbers(before.slice(split.index + 1).replace(/^taxiway /, '')),
    );
    if (!exit) continue;
    const { matches } = matchRadioCallsigns(address, planes);
    if (matches.length !== 1 || matches[0].hit[0] !== address) continue;
    choices.push({ id: matches[0].id, radio: 'again', approvedExit: exit });
  }
  if (choices.length === 1) return choices[0];
}
export function pilotClarification(
  raw: string,
  planes: Planes,
):
  | {
      id: string;
      radio: string;
      approvedExit?: string;
      affirmative?: boolean;
      runway?: string;
    }
  | undefined {
  const words = cleanInstruction(raw)
    .replace(/[?？]+$/, '')
    .trim();
  const { s, matches } = matchRadioCallsigns(words, planes);
  if (!matches.length) return exitApproval(words, planes);
  if (matches.length !== 1) return;
  const [{ id, hit }] = matches;
  if (hit.index !== 0 && hit.index + hit[0].length !== s.length) return;
  const command = commandNumbers(removeCallsigns(s, matches));
  if (!command) return { id, radio: 'goAhead' };
  if (
    /^(?:(?:are )?you )?ready(?: for (?:departure|take ?off))?$/.test(command)
  )
    return { id, radio: 'readiness' };
  const approval =
    command.match(/^(?:taxiway )?(.+) approved$/) ??
    command.match(/^approved (?:taxiway )?(.+)$/);
  if (approval && taxiwayId(approval[1]))
    return { id, radio: 'again', approvedExit: taxiwayId(approval[1]) };
  if (isConfirmation(command)) return { id, radio: 'again', affirmative: true };
  const { body } = towerInstruction(command);
  if (!/^(?:land and wait|land when ready)$/.test(body)) return;
  const runways = [
    ...new Set([...command.matchAll(runwayMention)].map(runwayId)),
  ];
  if (runways.length > 1) return;
  return { id, radio: 'confirmLineup', runway: runways[0] };
}
