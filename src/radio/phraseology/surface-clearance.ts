import type { Airport } from '../../airports/types.ts';
import { towerCanAddress } from '../../simulation/commands/authority.ts';
import type {
  Aircraft,
  ParsedClearance,
  SurfaceAction,
} from '../../simulation/types.ts';
import {
  radioCallPattern,
  radioDigitWords,
  taxiwayId,
  taxiwayPattern,
} from './radio-performance.ts';
import { operationalInstruction } from './instruction.ts';
import { runwayId, runwayLexeme } from './runways.ts';

const runway = '(?:(?:runway|rwy) )?' + runwayLexeme;
const surfaceVerb =
  /\b(?:cross|hold short|exit|vacate|turn (?:off|left|right)|contact ground|switch to ground|over to ground)\b/;
const directionalExit = new RegExp(
  '^(?:turn|exit) (left|right)(?: (?:at|on|via|to))?(?: taxiway)? (' +
    taxiwayPattern +
    ')',
);

function exitDirection(airport: Airport, rwy: string, name: string) {
  const exits = airport.directions[rwy]?.routes?.exits;
  if (!exits || !Object.hasOwn(exits, name)) return;
  // Rollout follows decreasing local x. The first displacement from the
  // centerline fixes the turn, even if the route bends back later.
  const turn = exits[name].exit.find(([, z]) => z !== 0);
  if (turn) return turn[1] > 0 ? 'left' : 'right';
}
// "On Tango, cross ..." still binds the clearance to Tango, including
// when a pilot has already turned off during transcription.
export const leadingExitLocation = new RegExp(
  '^(?:at|on) (?:taxiway )?' + taxiwayPattern + ' (?=cross |hold short )',
);
const exitName = new RegExp(
  '^(?:exit|vacate|turn off)(?: (?:the )?runway)?(?: (?:at|via|on))?(?: taxiway)? ' +
    '(when able|' +
    taxiwayPattern +
    ')',
);
// "Only" binds one crossing to an explicit terminal hold limit.
const singleCross = new RegExp(
  '^cross ' + runway + ' only (?:and )?hold short (?:of )?' + runway + '$',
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
  '^(?=runway |rwy )' +
    runway +
    ' +(?=hold short\\b|(?:expedite and )?cross\\b)',
);
const bareRunwayVerb =
  /^(hold short|cross)(?=$| +(?:and|then|expedite|without delay|contact ground|switch to ground|go over to ground|over to ground)\b)/;
const join = /^(?:(?:and then|then|and) +)/;
const expeditePrefix = /^expedite and (?=cross |exit |vacate |turn off )/;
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

export function parseSurface(
  raw: string,
  planes: Record<string, Aircraft>,
  airport: Airport,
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
    return { error: 'Say again. More than one callsign was heard.' };
  const first = hits.find((h) => h.at === 0),
    last = hits.find((h) => h.end === s.length);
  if (!first && !last) return { error: 'Say again, with the full callsign.' };
  const { id } = hits[0];
  let rest = operationalInstruction(
    s.slice(first?.end ?? 0, last?.at ?? s.length).trim(),
  )
    .replace(withdrawnCrossing, '')
    .replace(leadingExitLocation, 'exit $&');
  const actions: SurfaceAction[] = [];
  const turn = rest.match(directionalExit);
  if (turn) {
    const exit = taxiwayId(turn[2]);
    if (exitDirection(airport, planes[id].rwy, exit) !== turn[1])
      return { id, error: 'Unable. Check the exit and turn direction.' };
    const paced = withPace(
      { action: 'exit', exit },
      rest.slice(turn[0].length).trim(),
      false,
    );
    actions.push(paced.step);
    rest = paced.rest.replace(join, '');
  }
  if (singleCross.test(rest)) rest = rest.replace(' only ', ' ');
  return surfaceSteps(id, actions, rest, airport.groundFrequency);
}

function surfaceSteps(
  id: string,
  actions: SurfaceAction[],
  rest: string,
  groundFrequency?: string,
): ParsedClearance {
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
    const urgency = expeditePrefix.test(rest);
    rest = rest.replace(expeditePrefix, '');
    let matched = false;
    for (const [, re, make] of clauses) {
      const m = rest.match(re);
      if (!m) continue;
      const a = make(m);
      if (qualified && a.runway !== qualified)
        return {
          error:
            'Say again which runway: ' + qualified + ' or ' + a.runway + '.',
        };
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
  if (!actions.length) return { error: 'Say again the instruction.' };
  return { id, actions };
}
