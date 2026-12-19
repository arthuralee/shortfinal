import type { Aircraft, ParsedClearance, SurfaceAction } from './types.ts';
// Simulator language and taxi intentions; never authorizes a real clearance.
import { radioCallPattern } from '../radio/radio-performance.ts';

const direction = {
  left: 'L',
  l: 'L',
  right: 'R',
  r: 'R',
  center: 'C',
  c: 'C',
};
const digitNames = 'zero one two three four five six seven eight nine'.split(
  ' ',
);
const spoken = '(?:' + [...digitNames, 'oh'].join('|') + ')';
const runway =
  '(?:(?:runway|rwy) )?([0-3][0-9]|' +
  spoken +
  ' ' +
  spoken +
  '|(?:twenty|thirty) ' +
  spoken +
  ') *(left|right|center|l|r|c)?\\b';
const surfaceVerb =
  /\b(?:cross|hold short|exit|vacate|turn off|contact ground|switch to ground|over to ground)\b/;
const phonetic = {
  alpha: 'A',
  alfa: 'A',
  bravo: 'B',
  charlie: 'C',
  delta: 'D',
  echo: 'E',
  foxtrot: 'F',
  golf: 'G',
  hotel: 'H',
  kilo: 'K',
  lima: 'L',
  mike: 'M',
  november: 'N',
  papa: 'P',
  quebec: 'Q',
  romeo: 'R',
  sierra: 'S',
  tango: 'T',
  uniform: 'U',
  victor: 'V',
  whiskey: 'W',
  yankee: 'Y',
  zulu: 'Z',
};
const number = { one: '1', two: '2', three: '3', four: '4', five: '5' };
const exitName = new RegExp(
  '^(?:exit|vacate|turn off)(?: (?:the )?runway)?(?: (?:at|via|on))?(?: taxiway)? ' +
    '(when able|' +
    Object.keys(phonetic).join('|') +
    '|[a-z])(?: ?([1-5]|one|two|three|four|five))?\\b',
);
const verbs: [string, RegExp, (match: RegExpMatchArray) => SurfaceAction][] = [
  [
    'cross',
    new RegExp('^cross ' + runway),
    (m) => ({ action: 'cross', runway: runwayId(m) }),
  ],
  [
    'hold',
    new RegExp('^hold short (?:of )?' + runway),
    (m) => ({ action: 'hold', runway: runwayId(m) }),
  ],
  [
    'exit',
    exitName,
    (m) => ({
      action: 'exit',
      exit:
        m[1] === 'when able'
          ? m[1]
          : (phonetic[m[1]] ?? m[1].toUpperCase()) +
            (number[m[2]] ?? m[2] ?? ''),
    }),
  ],
];
function runwayId(m) {
  const n = m[1]
    .split(' ')
    .map(
      (word) =>
        ({ oh: '0', twenty: '2', thirty: '3' })[word] ??
        (digitNames.includes(word) ? digitNames.indexOf(word) : word),
    )
    .join('');
  return n + (direction[m[2]] ?? '');
}
// A controller can front the runway before a surface verb. Keep the
// qualifier attached to that clause; never discard a disagreeing repeat.
const preposedRunway = new RegExp(
  '^(?=runway |rwy )' + runway + ' +(?=hold short\\b|cross\\b)',
);
const bareRunwayVerb =
  /^(hold short|cross)(?=$| +(?:and|then|contact ground|switch to ground|go over to ground|over to ground)\b)/;
const join = /^(?:(?:and then|then|and) +)/;
export function parseSurface(
  raw: string,
  planes: Record<string, Aircraft>,
  groundFrequency?: string,
): ParsedClearance | null {
  const s = raw
    .toLowerCase()
    .replace(/(\d)\.(?=\d)/g, '$1 point ')
    .replace(/(?<!\d)\.(?=\d)/g, ' point ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  if (!surfaceVerb.test(s)) return null;
  // Only remove an exact addressed callsign at an endpoint. Do not use route
  // eligibility to select a callsign, or ignore other language mid-clearance.
  const hits = Object.values(planes)
    .filter(
      (p) =>
        !['departed', 'resequence', 'parked'].includes(p.phase) &&
        !(p.callsign && p.groundHandoff),
    )
    .flatMap((p) =>
      [...s.matchAll(radioCallPattern(p.callsign ?? p.id))].map((hit) => ({
        id: p.id,
        at: hit.index,
        end: hit.index + hit[0].length,
      })),
    );
  const fail = (error) => ({ error });
  if (!hits.length) return null; // Preserve the established callsign diagnostic.
  if (new Set(hits.map((h) => h.id)).size !== 1)
    return fail('Say again. More than one callsign was heard.');
  const first = hits.find((h) => h.at === 0),
    last = hits.find((h) => h.end === s.length);
  if (!first && !last) return fail('Say again, with the full callsign.');
  let rest = s.slice(first?.end ?? 0, last?.at ?? s.length).trim();
  const actions = [];
  // An optional frequency must match the local ground channel, including
  // the abbreviated decimal-only form used on the tower frequency.
  const [whole, fraction] = groundFrequency?.split('.') ?? [];
  const words = (n) => [...n].map((d) => digitNames[d]).join(' ');
  const frequency =
    whole && fraction
      ? '(?: (?:on )?(?:(?:' +
        words(whole) +
        '|' +
        whole +
        ') )?(?:point|decimal) (?:' +
        words(fraction) +
        '|' +
        fraction +
        '0{0,2}))?'
      : '';
  const ground = new RegExp(
    '^(?:contact|switch to|go over to|over to) ground' + frequency + '(?= |$)',
  );
  const clauses: typeof verbs = [
    ...verbs,
    ['handoffGround', ground, () => ({ action: 'handoffGround' })],
  ];
  while (rest) {
    const prefix = rest.match(preposedRunway),
      qualified = prefix ? runwayId(prefix) : null;
    if (prefix) rest = rest.slice(prefix[0].length);
    let matched = false;
    for (const [, re, make] of clauses) {
      const m = rest.match(re);
      if (!m) continue;
      const a = make(m);
      if (qualified && a.runway !== qualified)
        return fail(
          'Say again which runway: ' + qualified + ' or ' + a.runway + '.',
        );
      actions.push(a);
      rest = rest.slice(m[0].length).trim();
      matched = true;
      break;
    }
    if (!matched && qualified) {
      const m = rest.match(bareRunwayVerb);
      if (m) {
        actions.push({
          action: m[1] === 'cross' ? 'cross' : 'hold',
          runway: qualified,
        });
        rest = rest.slice(m[0].length).trim();
        matched = true;
      }
    }
    if (!matched)
      return fail(
        'Say again the full clearance, including the runway and any restriction.',
      );
    if (rest) rest = rest.replace(join, '');
  }
  if (!actions.length) return fail('Say again the instruction.');
  return { id: hits[0].id, actions };
}
