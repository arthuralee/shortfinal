import type { Aircraft, ParsedClearance, SurfaceAction } from './types.ts';
import {
  radioCallPattern,
  radioDigitWords,
  taxiwayId,
  taxiwayPattern,
} from '../radio/radio-performance.ts';
import { runwayId, runwayLexeme } from './runways.ts';

const runway = '(?:(?:runway|rwy) )?' + runwayLexeme;
const surfaceVerb =
  /\b(?:cross|hold short|exit|vacate|turn off|contact ground|switch to ground|over to ground)\b/;
const exitName = new RegExp(
  '^(?:exit|vacate|turn off)(?: (?:the )?runway)?(?: (?:at|via|on))?(?: taxiway)? ' +
    '(when able|' +
    taxiwayPattern +
    ')',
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
      exit: m[1] === 'when able' ? m[1] : taxiwayId(m[1]),
    }),
  ],
];
// A controller can front the runway before a surface verb. Keep the
// qualifier attached to that clause; never discard a disagreeing repeat.
const preposedRunway = new RegExp(
  '^(?=runway |rwy )' + runway + ' +(?=hold short\\b|cross\\b)',
);
const bareRunwayVerb =
  /^(hold short|cross)(?=$| +(?:and|then|contact ground|switch to ground|go over to ground|over to ground)\b)/;
const join = /^(?:(?:and then|then|and) +)/;

export function isSurfaceAction(step: unknown): step is SurfaceAction {
  if (!step || typeof step !== 'object' || !('action' in step)) return false;
  const fields = Object.keys(step).length;
  if (step.action === 'exit')
    return fields === 2 && 'exit' in step && typeof step.exit === 'string';
  if (step.action === 'cross' || step.action === 'hold')
    return fields === 2 && 'runway' in step && typeof step.runway === 'string';
  return step.action === 'handoffGround' && fields === 1;
}

export function parseSurface(
  raw: string,
  planes: Record<string, Aircraft>,
  groundFrequency?: string,
): ParsedClearance | null {
  const s = raw
    .toLowerCase()
    .replace(/(\d)\.(?=\d)/g, '$1 point ')
    .replace(/(?<!\d)\.(?=\d)/g, ' point ')
    .replace(/[^a-z0-9 ?？]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  if (!surfaceVerb.test(s)) return null;
  // Only remove an exact addressed callsign at an endpoint. Do not use route
  // eligibility to select a callsign, or ignore other language mid-clearance.
  const hits = Object.values(planes)
    .filter(
      (p) =>
        !['departed', 'resequence', 'parked'].includes(p.phase) &&
        (!p.callsign || !p.groundHandoff || !!p.nextCrossingRunway),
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
  const frequency =
    whole && fraction
      ? '(?: (?:on )?(?:(?:' +
        radioDigitWords(whole) +
        '|' +
        whole +
        ') )?(?:point|decimal) (?:' +
        radioDigitWords(fraction) +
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
      return {
        error:
          'Say again the full clearance, including the runway and any restriction.',
        dialogue: true,
      };
    if (rest) rest = rest.replace(join, '');
  }
  if (!actions.length) return fail('Say again the instruction.');
  return { id: hits[0].id, actions };
}
