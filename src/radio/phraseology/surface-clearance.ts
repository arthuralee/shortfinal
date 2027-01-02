import { towerCanAddress } from '../../simulation/commands/authority.ts';
import type {
  Aircraft,
  ParsedClearance,
  SurfaceAction,
} from '../../simulation/types.ts';
import {
  radioCallPattern,
  radioDigitWords,
  spokenTaxiwayPattern,
  taxiwayId,
  taxiwayPattern,
} from './radio-performance.ts';
import { operationalInstruction } from './instruction.ts';
import { crossingVerb, runwayId, runwayLexeme } from './runways.ts';

const runway = '(?:(?:runway|rwy) )?' + runwayLexeme;
const surfaceVerb =
  /\b(?:cross|crossway|hold short|exit|vacate|turn off|contact ground|switch to ground|over to ground)\b/;
// "On Tango, cross ..." still binds the clearance to Tango, including
// when a pilot has already turned off during transcription.
export const leadingExitLocation = new RegExp(
  '^(?:at|on) (?:taxiway )?' +
    taxiwayPattern +
    ' (?=' +
    crossingVerb +
    ' |hold short )',
);
const exitName = new RegExp(
  '^(?:exit|vacate|turn off)(?: (?:the )?runway)?(?: (?:at|via|on))?(?: taxiway)? ' +
    '(when able|' +
    taxiwayPattern +
    ')',
);
// "Only" binds one crossing to an explicit terminal hold limit.
const singleCross = new RegExp(
  '^' +
    crossingVerb +
    ' ' +
    runway +
    ' only (?:and )?hold short (?:of )?' +
    runway +
    '$',
);
// "Actually" can withdraw a crossing for a complete hold instruction,
// never release a hold or discard the first clause of a longer plan.
const withdrawnCrossing = new RegExp(
  '^(?:cross|taxi across) ' +
    runway +
    ' actually (?=hold short (?:of )?' +
    runway +
    '$)',
);
const verbs: [string, RegExp, (match: RegExpMatchArray) => SurfaceAction][] = [
  [
    'cross',
    new RegExp('^' + crossingVerb + ' ' + runway),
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
  '^(?=runway |rwy )' +
    runway +
    ' +(?=hold short\\b|(?:expedite and )?cross\\b)',
);
const bareRunwayVerb =
  /^(hold short|cross)(?=$| +(?:and|then|expedite|without delay|contact ground|switch to ground|go over to ground|over to ground)\b)/;
const join = /^(?:(?:and then|then|and) +)/;
const expeditePrefix =
  /^expedite and (?=cross |crossway |exit |vacate |turn off )/;
const expediteSuffix = {
  cross: /^(?:and )?(?:expedite(?: (?:the )?crossing)?|without delay)(?= |$)/,
  exit: /^(?:and )?(?:expedite(?: vacating (?:the )?runway)?|without delay)(?= |$)/,
};

function withPace(step: SurfaceAction, rest: string, prefix: boolean) {
  if (step.action !== 'cross' && step.action !== 'exit') return { step, rest };
  const suffix = rest.match(expediteSuffix[step.action]);
  return {
    step: prefix || suffix ? { ...step, expedite: true as const } : step,
    rest: suffix ? rest.slice(suffix[0].length).trim() : rest,
  };
}

// Tower can abbreviate the Ground frequency to its decimal part.
function groundContact(groundFrequency?: string) {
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
  return new RegExp(
    '^(?:contact|switch to|go over to|over to) ground' + frequency + '(?= |$)',
  );
}

const turnWords =
  /\b(?:next (?:available )?(?:left|right)|turn (?:left|right)|(?:left|right) (?:turn|on|at|via))\b/;
const turn = new RegExp(
  '^(?:take (?:the )?|turn |exit |vacate )?(next (?:available )?)?(left|right)(?: turn)?' +
    '(?: (?:(?:(?:on|at|via|to) (?:taxiway )?|taxiway )(' +
    taxiwayPattern +
    ')|(' +
    spokenTaxiwayPattern +
    ')))?(?= |$)',
);
const fail = (error: string) => ({ error });

export function parseSurface(
  raw: string,
  planes: Record<string, Aircraft>,
  groundFrequency?: string,
  directionalExit?: (
    p: Aircraft,
    side: 'left' | 'right',
    next: boolean,
    name?: string,
  ) => string | undefined,
): ParsedClearance | null {
  const s = raw
    .toLowerCase()
    .replace(/(\d)\.(?=\d)/g, '$1 point ')
    .replace(/(?<!\d)\.(?=\d)/g, ' point ')
    .replace(/[^a-z0-9 ?？]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  if (!surfaceVerb.test(s) && !(directionalExit && turnWords.test(s)))
    return null;
  // Only remove an exact addressed callsign at an endpoint. Do not use route
  // eligibility to select a callsign, or ignore other language mid-clearance.
  const hits = Object.values(planes)
    .filter(towerCanAddress)
    .flatMap((p) =>
      [...s.matchAll(radioCallPattern(p.callsign ?? p.id))].map((hit) => ({
        id: p.id,
        at: hit.index,
        end: hit.index + hit[0].length,
      })),
    );
  if (!hits.length) return null; // Preserve the established callsign diagnostic.
  if (new Set(hits.map((h) => h.id)).size !== 1)
    return fail('Say again. More than one callsign was heard.');
  const first = hits.find((h) => h.at === 0),
    last = hits.find((h) => h.end === s.length);
  if (!first && !last) return fail('Say again, with the full callsign.');
  let rest = operationalInstruction(
    s.slice(first?.end ?? 0, last?.at ?? s.length).trim(),
  )
    .replace(withdrawnCrossing, '')
    .replace(leadingExitLocation, 'exit $&');
  const id = hits[0].id;
  const direction = rest.match(turn);
  if (direction && directionalExit && direction[0] !== direction[2]) {
    const [prefix, next, side, named, spoken] = direction;
    const name = named ?? spoken;
    const exit = directionalExit(
      planes[id],
      side === 'left' ? 'left' : 'right',
      !!next,
      name && taxiwayId(name),
    );
    if (!exit)
      return {
        id,
        error:
          'Unable to identify a suitable exit on that side. Specify the taxiway.',
      };
    // Only replace the turn clause. The usual grammar must consume all
    // crossings, hold limits, frequencies and any additional restrictions.
    rest = 'exit at ' + exit.toLowerCase() + rest.slice(prefix.length);
  }
  if (!surfaceVerb.test(rest)) return null;
  return surfaceActions(rest, id, groundFrequency);
}

function surfaceActions(
  rest: string,
  id: string,
  groundFrequency?: string,
): ParsedClearance {
  const actions: SurfaceAction[] = [];
  const clauses: typeof verbs = [
    ...verbs,
    [
      'handoffGround',
      groundContact(groundFrequency),
      () => ({ action: 'handoffGround' }),
    ],
  ];
  while (rest) {
    if (singleCross.test(rest) && actions.every((a) => a.action === 'exit'))
      rest = rest.replace(' only ', ' ');
    const prefix = rest.match(preposedRunway),
      qualified = prefix ? runwayId(prefix) : null;
    if (prefix) rest = rest.slice(prefix[0].length);
    const urgency = expeditePrefix.test(rest);
    rest = rest.replace(expeditePrefix, '');
    let matched = false;
    for (const [, re, make] of clauses) {
      const m = rest.match(re);
      if (!m) continue;
      const a = make(m);
      if (qualified && a.runway !== qualified)
        return fail(
          'Say again which runway: ' + qualified + ' or ' + a.runway + '.',
        );
      const paced = withPace(a, rest.slice(m[0].length).trim(), urgency);
      actions.push(paced.step);
      rest = paced.rest;
      matched = true;
      break;
    }
    if (!matched && qualified) {
      const m = rest.match(bareRunwayVerb);
      if (m) {
        const paced = withPace(
          { action: m[1] === 'cross' ? 'cross' : 'hold', runway: qualified },
          rest.slice(m[0].length).trim(),
          urgency,
        );
        actions.push(paced.step);
        rest = paced.rest;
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
  return { id, actions };
}
