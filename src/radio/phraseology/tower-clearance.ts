import type { FlightStrip, ParsedClearance } from '../../simulation/types.ts';
import { RADIO_DIGITS as N, radioCallPattern } from './radio-performance.ts';
import { runwayId, runwayLexeme } from './runways.ts';
export { sayCall } from './radio-performance.ts';
export function mostlyNonLatin(text: string) {
  const letters = text.match(/\p{L}/gu) || [];
  return (
    letters.length > 0 &&
    letters.filter((x) => !/\p{Script=Latin}/u.test(x)).length >
      letters.length / 3
  );
}
// Diagnostics only: never use this fragment to select or move an aircraft.
const spokenTens: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const spokenTeens = [
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
function heardFlightNumber(text: string) {
  const names: Record<string, string> = {
    ual: 'United',
    united: 'United',
    jbu: 'JetBlue',
    jetblue: 'JetBlue',
    'jet blue': 'JetBlue',
    delta: 'Delta',
    dal: 'Delta',
    aal: 'American',
    american: 'American',
    singapore: 'Singapore',
    sia: 'Singapore',
  };
  const hits = [
    ...text.matchAll(
      /\b(united|ual|jet ?blue|jbu|delta|dal|american|aal|singapore|sia)(?: +flight)?(?= +|[0-9]) *(.*?)(?=\b(?:runway|rwy|cleared|clear|line|hold|taxi|contact|switch|continue|go|exit)\b|$)/g,
    ),
  ];
  if (hits.length !== 1) return null;
  const [, carrier, number] = hits[0],
    parts = number.trim().split(/ +/);
  if (!parts[0] || parts.length > 6) return null;
  let digits = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i],
      unit = N.indexOf(p),
      teen = spokenTeens.indexOf(p);
    if (/^\d{1,4}$/.test(p)) digits += p;
    else if (unit >= 0) digits += unit;
    else if (p === 'oh') digits += '0';
    else if (p === 'niner') digits += '9';
    else if (teen >= 0) digits += 10 + teen;
    else if (Object.hasOwn(spokenTens, p)) {
      const next = N.indexOf(parts[i + 1]);
      digits += spokenTens[p] + (next > 0 ? next : 0);
      if (next > 0) i++;
    } else return null;
  }
  // The diagnostic decoder only proposes digits. Require the entire fragment
  // to match a supported callsign form before showing those digits to the player.
  // "twenty eight three" must not be presented as 283, nor repaired to 2083.
  if (digits.length > 5) return null;
  const id = names[carrier] + ' ' + digits,
    fragment = carrier + ' ' + number.trim();
  return fragment.match(radioCallPattern(id))?.[0] === fragment ? id : null;
}
// The transcription service can render grouped digits with literal hyphens.
// Treat the local station as a salutation before or just after the callsign,
// never as arbitrary filler inside the command or a contact instruction.
export function normalizeTowerAddress(
  raw: string,
  planes: Record<
    string,
    Pick<FlightStrip, 'phase' | 'callsign' | 'groundHandoff'>
  >,
  airport?: string[],
) {
  const text = raw
    .replace(/[-‐‑‒–—−]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const name = airport?.length ? '(?:(?:' + airport.join('|') + ') )?' : '';
  const station = new RegExp(
    '^' + name + 'tower(?=$|[ ,.;:])(?:[ ,.;:]*)',
    'i',
  );
  const leading = text.match(station);
  if (leading) return text.slice(leading[0].length);
  for (const id of Object.keys(planes)) {
    const call = radioCallPattern(planes[id].callsign ?? id).exec(text);
    if (call?.index !== 0) continue;
    const rest = text.slice(call[0].length).replace(/^[ ,.;:]+/, '');
    const addressed = rest.match(station);
    if (addressed) return call[0] + ' ' + rest.slice(addressed[0].length);
  }
  return text;
}
// Resolve a spoken correction before interpreting the clearance.
// A replacement is a fresh instruction, not a command appended to the old one.
const towerCorrectionStart =
  /^(?:cross|hold|exit|vacate|turn off|contact|switch to|go over to|go around|continue|runway|rwy|clear(?:ed)?|line up)\b/i;

export function resolveRadioCorrection(
  raw: string,
  planes: Record<
    string,
    Pick<
      FlightStrip,
      'phase' | 'callsign' | 'groundHandoff' | 'nextCrossingRunway'
    >
  >,
  towerCrossings: boolean,
  instructionStart = towerCorrectionStart,
): { text: string; error?: never } | { text?: never; error: string } {
  const marker = /\b(?:correction|make that)\b/gi,
    marks = [...raw.matchAll(marker)];
  if (!marks.length) return { text: raw };
  const last = marks[marks.length - 1];
  const before = raw.slice(0, last.index).trim(),
    after = raw.slice(last.index + last[0].length).replace(/^[,.;:\s-]+/, '');
  const error = 'Say again the corrected instruction and callsign.';
  if (!after || /\b(?:not|no)\s*[,;:]?\s*$/i.test(before)) return { error };
  const addresses = (part: string) => {
    const words = part
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Object.keys(planes)
      .filter(
        (id) =>
          !['departed', 'resequence', 'parked'].includes(
            planes[id].phase ?? '',
          ) &&
          (!(planes[id].callsign && planes[id].groundHandoff) ||
            (towerCrossings && planes[id].nextCrossingRunway)),
      )
      .flatMap((id) =>
        [...words.matchAll(radioCallPattern(planes[id].callsign ?? id))].map(
          (hit) => ({
            id,
            start: hit.index === 0,
            end: hit.index + hit[0].length === words.length,
          }),
        ),
      );
  };
  const explicit = addresses(after);
  if (explicit.some((x) => x.start || x.end)) return { text: after };
  // An omitted callsign is inherited only from a clearly addressed turn.
  // Require the replacement to start with an instruction, not another (unknown) address.
  if (explicit.length || !instructionStart.test(after)) return { error };
  const previous = addresses(before),
    first = previous.find((x) => x.start);
  if (!first || previous.some((x) => x.id !== first.id)) return { error };
  return { text: (planes[first.id].callsign ?? first.id) + ' ' + after };
}

export function radioAddress(
  raw: string,
  planes: Record<
    string,
    Pick<
      FlightStrip,
      'callsign' | 'phase' | 'groundHandoff' | 'nextCrossingRunway'
    >
  >,
) {
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const ids = Object.entries(planes)
    .filter(
      ([, plane]) =>
        (!plane.groundHandoff || plane.nextCrossingRunway) &&
        !['departed', 'resequence', 'parked'].includes(plane.phase ?? ''),
    )
    .filter(([id, plane]) =>
      [...words.matchAll(radioCallPattern(plane.callsign ?? id))].some(
        (hit) => hit.index === 0 || hit.index + hit[0].length === words.length,
      ),
    );
  return ids.length === 1 ? ids[0][0] : undefined;
}

type Planes = Parameters<typeof radioAddress>[1];

export function cleanInstruction(raw: string, keepQuestions: boolean) {
  return raw
    .toLowerCase()
    .replace(/(\d{3})\.(\d{1,3})\b/g, '$1 point $2')
    .replace(keepQuestions ? /[^a-z0-9 ?？]/g : /[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchRadioCallsigns(
  words: string,
  planes: Planes,
  allowGroundCrossings: boolean,
) {
  let s = words;
  s = s.replace(/\b(?:wun|wonn)\b/g, 'one');
  // Expand aliases before the existing digit-by-digit parser, without consuming
  // the command or translating numbers anywhere else in the transmission.
  for (const id of Object.keys(planes)) {
    const callsign = planes[id].callsign ?? id;
    const [name, n] = callsign.toLowerCase().split(' ');
    s = s.replace(radioCallPattern(callsign), name + ' ' + n);
  }
  const digitAliases: Record<string, string> = {
    niner: '9',
    fife: '5',
    tree: '3',
    too: '2',
    won: '1',
  };
  const digitPatterns: Record<string, string> = {
    2: '(?:2|to|too)',
    4: '(?:4|for)',
    1: '(?:1|won)',
    8: '(?:8|ate)',
  };
  s = s
    .split(' ')
    .map((w) => {
      const i = N.indexOf(w);
      return i >= 0 ? String(i) : (digitAliases[w] ?? w);
    })
    .join(' ')
    .replace(/(?<=\d) (?=\d)/g, '');
  const aliases: Record<string, string> = {
    united: 'united',
    jetblue: 'jet[ -]?blue',
    delta: 'delta',
  };
  const matches = Object.keys(planes)
    .flatMap((k) => {
      const p = planes[k];
      if (
        ['departed', 'resequence'].includes(p.phase ?? '') ||
        (p.callsign &&
          (p.phase === 'parked' ||
            (p.groundHandoff &&
              (!allowGroundCrossings || !p.nextCrossingRunway))))
      )
        return [];
      const [w, n] = (p.callsign ?? k).toLowerCase().split(' ');
      const names = aliases[w] ?? w;
      const d = [...n].map((x) => digitPatterns[x] ?? x).join(' *');
      return [
        ...s.matchAll(new RegExp('\\b(?:' + names + ') +' + d + '\\b', 'g')),
      ].map((hit) => ({ id: k, hit }));
    })
    .sort((a, b) => a.hit.index - b.hit.index);
  return { s, matches };
}

export function unknownCallsign(raw: string): ParsedClearance {
  const heard = heardFlightNumber(
    raw
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  return {
    error: heard
      ? 'Heard ' + heard + '. Say again with the full callsign.'
      : 'Say again, with the full callsign.',
  };
}

export function removeCallsigns(
  s: string,
  matches: ReturnType<typeof matchRadioCallsigns>['matches'],
) {
  for (const { hit } of matches.toReversed())
    s = s.slice(0, hit.index) + ' ' + s.slice(hit.index + hit[0].length);
  return s.replace(/\s+/g, ' ').trim();
}

const runwayQualifier = '(?:runway|rwy) *' + runwayLexeme;
const windReport =
  'wind (?:calm|(?:[0-9]{3}|variable) at [0-9]{1,2}(?: (?:gusts?|gusting) [0-9]{1,2})?(?: knots)?)';
const qualifier = '(?:' + runwayQualifier + '|' + windReport + ')';
const qualifiedCommand = new RegExp(
  '^(?:' + qualifier + ' )*(?<instruction>.+?)(?: ' + qualifier + ')*$',
);
const runwayMention = new RegExp('\\b' + runwayQualifier, 'g');
const towerCommands: [RegExp, string][] = [
  [/^go around(?: go around)?$/, 'around'],
  [/^continue(?: approach)?$/, 'continue'],
  [/^clear(?:ed)?(?: for| to)? take ?off$/, 'takeoff'],
  [/^clear(?:ed)?(?: to| for)? land$/, 'land'],
  [/^line up and wait$/, 'lineup'],
  [
    /^(?:contact|switch to) departure(?: (?:on )?[0-9]{3} (?:point|decimal) [0-9]{1,3})?$/,
    'handoff',
  ],
];

export function parseTowerClearance(
  raw: string,
  planes: Planes,
  departureFrequency?: string,
): ParsedClearance {
  if (mostlyNonLatin(raw))
    return {
      error: 'Say again. The transmission was not clear enough to read.',
    };

  const corrected = resolveRadioCorrection(
    normalizeTowerAddress(raw, planes),
    planes,
    true,
  );
  if (corrected.error !== undefined) return corrected;
  raw = normalizeTowerAddress(corrected.text, planes);
  const { s, matches } = matchRadioCallsigns(
    cleanInstruction(raw, true),
    planes,
    true,
  );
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
  const command = removeCallsigns(s, matches);
  const body = command.match(qualifiedCommand)?.groups?.instruction ?? '';
  const action = towerCommands.find(([pattern]) => pattern.test(body))?.[1];
  if (!action)
    return {
      id,
      error: 'Say again. That instruction or combination is not supported.',
      dialogue: true,
    };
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
  return runways.length ? { id, action, runway: runways[0] } : { id, action };
}
