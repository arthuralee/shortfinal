import type { FlightStrip, ParsedClearance } from './types.ts';
import { OPS } from '../airports/brookhaven/layout.ts';
import {
  RADIO_DIGITS as N,
  radioCallPattern,
} from '../radio/radio-performance.ts';
import { runwayId, runwayLexeme } from './runways.ts';
export { sayCall } from '../radio/radio-performance.ts';
export function mostlyNonLatin(text: string) {
  const letters = text.match(/\p{L}/gu) || [];
  return (
    letters.length > 0 &&
    letters.filter((x) => !/\p{Script=Latin}/u.test(x)).length >
      letters.length / 3
  );
}
// Diagnostics only: never use this fragment to select or move an aircraft.
const spokenTens = {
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
function heardFlightNumber(text) {
  const names = {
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
  const name = airport ? '(?:' + airport.join('|') + ')' : 'brookhaven';
  const station = new RegExp(
    '^(?:(?:' + name + ') )?tower(?=$|[ ,.;:])(?:[ ,.;:]*)',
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
// Resolve a spoken correction before either airport interprets the clearance.
// A replacement is a fresh instruction, not a command appended to the old one.
export function resolveRadioCorrection(
  raw: string,
  planes: Record<
    string,
    Pick<
      FlightStrip,
      'phase' | 'callsign' | 'groundHandoff' | 'nextCrossingRunway'
    >
  >,
  towerCrossings = false,
): { text?: string; error?: string } {
  const marker = /\b(?:correction|make that)\b/gi,
    marks = [...raw.matchAll(marker)];
  if (!marks.length) return { text: raw };
  const last = marks.at(-1);
  const before = raw.slice(0, last.index).trim(),
    after = raw.slice(last.index + last[0].length).replace(/^[,.;:\s-]+/, '');
  const error = 'Say again the corrected instruction and callsign.';
  if (!after || /\b(?:not|no)\s*[,;:]?\s*$/i.test(before)) return { error };
  const addresses = (part) => {
    const words = part
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Object.keys(planes)
      .filter(
        (id) =>
          !['departed', 'resequence', 'parked'].includes(planes[id].phase) &&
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
  if (
    explicit.length ||
    !/^(?:cross|hold|exit|vacate|turn off|contact|switch to|go over to|go around|continue|runway|rwy|clear(?:ed)?|line up|resume|taxi|push|stop|follow)\b/i.test(
      after,
    )
  )
    return { error };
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
        !['departed', 'resequence', 'parked'].includes(plane.phase),
    )
    .filter(([id, plane]) =>
      [...words.matchAll(radioCallPattern(plane.callsign ?? id))].some(
        (hit) => hit.index === 0 || hit.index + hit[0].length === words.length,
      ),
    );
  return ids.length === 1 ? ids[0][0] : undefined;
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

export function parse(
  raw: string,
  planes: Record<
    string,
    Pick<
      FlightStrip,
      'phase' | 'callsign' | 'groundHandoff' | 'nextCrossingRunway'
    >
  >,
  scope?: 'tower',
  departureFrequency?: string,
): ParsedClearance {
  if (mostlyNonLatin(raw))
    return {
      error: 'Say again. The transmission was not clear enough to read.',
    };

  const corrected = resolveRadioCorrection(
    normalizeTowerAddress(raw, planes),
    planes,
    scope === 'tower',
  );
  if (corrected.error) return corrected;
  raw = normalizeTowerAddress(corrected.text, planes);
  let s = raw
    .toLowerCase()
    .replace(/(\d{3})\.(\d{1,3})\b/g, '$1 point $2')
    .replace(scope === 'tower' ? /[^a-z0-9 ?？]/g : /[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    scope !== 'tower' &&
    /\b(?:not|don t|no|negative|disregard|cancel|correction|except|unless|after|before)\b/.test(
      s,
    )
  )
    return {
      error:
        'Say again. Conditional, negative, and cancelled instructions are not supported on this frequency.',
    };
  if (scope !== 'tower')
    s = s.replace(/\brunway twenty[- ]seven\b/g, 'runway 27');
  s = s.replace(/\b(?:wun|wonn)\b/g, 'one');
  // Expand aliases before the existing digit-by-digit parser, without consuming
  // the command or translating numbers anywhere else in the transmission.
  for (const id of Object.keys(planes)) {
    const callsign = planes[id].callsign ?? id;
    const [name, n] = callsign.toLowerCase().split(' ');
    s = s.replace(radioCallPattern(callsign), name + ' ' + n);
  }
  s = s
    .split(' ')
    .map((w) => {
      const i = N.indexOf(w);
      return i >= 0
        ? '' + i
        : {
            niner: '9',
            fife: '5',
            tree: '3',
            too: '2',
            won: '1',
            to: 'to',
            for: 'for',
          }[w] || w;
    })
    .join(' ')
    .replace(/(?<=\d) (?=\d)/g, '');
  const matches = Object.keys(planes)
    .flatMap((k) => {
      const p = planes[k];
      if (
        ['departed', 'resequence'].includes(p.phase) ||
        (p.callsign &&
          (p.phase === 'parked' ||
            (p.groundHandoff && (scope !== 'tower' || !p.nextCrossingRunway))))
      )
        return [];
      const [w, n] = (p.callsign ?? k).toLowerCase().split(' ');
      const names =
        { united: 'united', jetblue: 'jet[ -]?blue', delta: 'delta' }[w] || w;
      const d = [...n]
        .map(
          (x) =>
            ({
              2: '(?:2|to|too)',
              4: '(?:4|for)',
              1: '(?:1|won)',
              8: '(?:8|ate)',
            })[x] || x,
        )
        .join(' *');
      return [
        ...s.matchAll(new RegExp('\\b(?:' + names + ') +' + d + '\\b', 'g')),
      ].map((hit) => ({ id: k, hit }));
    })
    .sort((a, b) => a.hit.index - b.hit.index);
  if (scope !== 'tower' && /\bfollow\b/.test(s)) {
    if (matches.length !== 2 || matches[0].id === matches[1].id)
      return { error: 'Say again both callsigns for the traffic sequence.' };
    const [follower, leader] = matches;
    const between = s
      .slice(follower.hit.index + follower.hit[0].length, leader.hit.index)
      .trim();
    const after = s.slice(leader.hit.index + leader.hit[0].length).trim();
    if (
      follower.hit.index !== 0 ||
      !/^(?:number 2 )?follow$/.test(between) ||
      (after &&
        !/^(?:runway 27 cleared to land|cleared to land(?: runway 27)?)$/.test(
          after,
        ))
    )
      return {
        error: 'Say again the traffic to follow and any landing clearance.',
      };
    return {
      id: follower.id,
      action: after ? 'followLand' : 'follow',
      destination: leader.id,
    };
  }
  if (!matches.length) {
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
  if (new Set(matches.map((m) => m.id)).size > 1)
    return { error: 'Say again. More than one callsign was heard.' };
  const [{ id }] = matches;
  if (
    scope === 'tower' &&
    matches.some(
      ({ hit }) => hit.index !== 0 && hit.index + hit[0].length !== s.length,
    )
  )
    return {
      id,
      error: 'Say again with the callsign at either end.',
      dialogue: true,
    };
  // A repeated identical ID (at both ends of a turn) is still one aircraft.
  for (const { hit } of matches.toReversed())
    s = s.slice(0, hit.index) + ' ' + s.slice(hit.index + hit[0].length);
  s = s.replace(/\s+/g, ' ').trim();
  if (scope === 'tower') {
    const body = s.match(qualifiedCommand)?.groups.instruction;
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
    const runways = [...new Set([...s.matchAll(runwayMention)].map(runwayId))];
    if (runways.length > 1)
      return {
        id,
        error: 'Say again which runway: ' + runways.join(' or ') + '.',
      };
    return runways.length ? { id, action, runway: runways[0] } : { id, action };
  }
  if (/\b(?:confirm|verify|say again|repeat)\b/.test(s))
    return { id, error: 'Say again. State the instruction directly.' };
  const runways = [
    ...s.matchAll(/\b(?:runway|rwy)\s*(\d+)(?:\s+(left|right|center))?\b/g),
  ];
  if (runways.some((m) => m[1] !== '27' || m[2]))
    return { error: 'Say again runway. Runway two seven is active.' };
  if (/\b(?:left|right|center) runway\b/.test(s))
    return { error: 'Say again runway. Runway two seven is active.' };
  // One deliberately bounded compound clearance: Alpha to the north stand via Charlie.
  if (/\bnorth parking\b/.test(s)) {
    if (
      /^taxi to north parking via (?:taxiway )?(?:alpha|alfa) cross runway 27 at (?:taxiway )?charlie$/.test(
        s,
      )
    )
      return { id, action: 'northTaxi' };
    return {
      id,
      error: 'Say again North Parking route and crossing at Charlie.',
    };
  }
  // Treat the trailing handoff as a separate ordered act, not a second target.
  // Consume the complete phrase so a partial or ambiguous clearance cannot move anything.
  const chained = s.match(
    /^((?:cross (?:runway )?27(?: (?:at|via) (?:taxiway )?charlie)?|(?:exit|vacate|turn off)(?: (?:at|via))?(?: taxiway)? (?:bravo|delta))) (?:(?:and )?then |and )?((?:contact|switch to) ground(?: 121 (?:point|decimal) 7(?:0{0,2})?)?)$/,
  );
  if (chained) {
    const head = chained[1],
      action = head.startsWith('cross')
        ? 'cross'
        : head.endsWith('bravo')
          ? 'exitBravo'
          : 'exitDelta';
    return { id, action, then: 'handoffGround' };
  }
  const xs: [RegExp, string][] = [
    [/\bgo around\b/, 'around'],
    [/\bcontinue(?: approach)?\b(?! taxi)/, 'continue'],
    [
      /\b(?:cleared|clear)(?: for| to)? (?:takeoff|take off|take-off)\b/,
      'takeoff',
    ],
    [/\b(?:cleared|clear)(?: to| for)? land\b/, 'land'],
    [/\bline up and wait\b/, 'lineup'],
    [/\bcross (?:runway )?(?:27|the runway)\b/, 'cross'],
    [/\bhold short\b/, 'hold'],
    [/\b(?:hold position|stop (?:taxiing|where you are))\b/, 'holdpos'],
    [/\b(?:resume taxi|continue taxi(?:ing)?)\b/, 'resume'],
    [/\b(?:exit|vacate|turn off)\b/, 'exit'],
    [/\btaxi\b/, 'taxi'],
    [/\b(?:pushback|push back|push and start)\b/, 'push'],
    [/\b(?:contact|switch to) departure\b/, 'handoff'],
    [/\b(?:contact|switch to) ground\b/, 'handoffGround'],
  ];
  let found = xs.filter(([r]) => r.test(s));
  if (found.some(([, a]) => a === 'resume'))
    found = found.filter(([, a]) => a !== 'taxi');
  if (
    found.length === 2 &&
    found.some(([, a]) => a === 'taxi') &&
    found.some(([, a]) => a === 'hold')
  )
    found = found.filter(([, a]) => a === 'taxi');
  if (
    found.some(([, a]) => a === 'taxi') &&
    /\bvia\b/.test(s) &&
    (!/\bvia (?:taxiway )?(?:alpha|alfa|a)\b/.test(s) ||
      /\b(?:bravo|charlie|delta|echo)\b/.test(s))
  )
    return { error: 'Unable. Only taxiway Alpha is in service.' };
  if (found.length !== 1)
    return {
      error: 'Say again. That instruction or combination is not supported.',
      dialogue: true,
    };
  const action = found[0][1];
  if (
    action === 'cross' &&
    id === OPS &&
    /\b(?:at|via)\b/.test(s) &&
    !/\b(?:at|via) (?:taxiway )?charlie\b/.test(s)
  )
    return {
      error: 'Airport Four is holding at Charlie. Say again crossing point.',
    };
  if (
    action === 'handoff' &&
    /\b(?:point|decimal)\b/.test(s) &&
    !/\b124 (?:point|decimal) 7(?:0{0,2})\b/.test(s)
  )
    return { error: 'Say again departure frequency.' };
  if (
    action === 'handoffGround' &&
    /\b(?:point|decimal)\b/.test(s) &&
    !/\b(?:ground |121 )(?:point|decimal) 7(?:0{0,2})\b/.test(s)
  )
    return { error: 'Say again ground frequency.' };
  if (action === 'taxi' && /\btaxi to\b/.test(s)) {
    const dest = s.match(/\btaxi to(?: the)? (parking|runway 27)\b/)?.[1];
    if (!dest) return { id, error: 'Unable, taxi destination not available.' };
    return { id, action, destination: dest === 'parking' ? 'park' : 'hold' };
  }
  if (action === 'exit') {
    const exits = [...s.matchAll(/\b(bravo|delta)\b/g)].map((m) => m[1]);
    if (exits.length !== 1) return { id, error: 'Say again exit.' };
    return { id, action: exits[0] === 'bravo' ? 'exitBravo' : 'exitDelta' };
  }
  return { id, action };
}
