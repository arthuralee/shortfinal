import { operationalInstruction } from '../radio/phraseology/instruction.ts';
import {
  crossingVerb,
  runwayId,
  runwayLexeme,
} from '../radio/phraseology/runways.ts';
import {
  taxiwayId,
  taxiwayPattern,
} from '../radio/phraseology/radio-performance.ts';
import type { ParsedClearance, SurfaceAction } from '../simulation/types.ts';
import { taxiParts } from '../simulation/ground-radio.ts';

// Discard only whole conversational boundaries. Unknown words between facts
// must still be accounted for, even if the model labels them as courtesies.
const request =
  /^(?:(?:i|we) (?:(?:would like|d like|need|want) you to|(?:will|ll) have you)|let s (?:have|get) you|you have permission to) /;
export function requestBody(words: string) {
  return operationalInstruction(
    operationalInstruction(words)
      .replace(request, '')
      .replace(/ (?:for me|for us|at this time)$/, ''),
  );
}

const namedRunway = new RegExp(
  '\\b(?:runway|rwy) *' + runwayLexeme + '(?: at (' + taxiwayPattern + '))?',
  'g',
);
const clearances: Record<string, RegExp> = {
  lineup: /^(?:line up|lineup) and wait$/,
  takeoff: /^(?:(?:you are|you re) )?cleared for take ?off$/,
  land: /^(?:(?:you are|you re) )?cleared to land$/,
};

function matchesClearance(
  body: string,
  proposal: ParsedClearance,
  verb: RegExp,
) {
  const locations = [...body.matchAll(namedRunway)];
  if (locations.length !== 1) return false;
  const [location] = locations;
  if (runwayId(location) !== proposal.runway) return false;
  const entry = location[3] && taxiwayId(location[3]);
  if (entry !== proposal.departureEntry) return false;
  const before = body.slice(0, location.index).trim();
  const after = body.slice(location.index + location[0].length).trim();
  if (!before || before === 'for' || before === 'on')
    return verb.test(requestBody(after));
  if (after) return false;
  return verb.test(before.replace(/ (?:on|from|onto|for|on to)$/, ''));
}

const limit = new RegExp('^(?:(?:the )?(?:runway|rwy) )?' + runwayLexeme);
const surface = {
  cross: new RegExp(
    '^(?:(?:you are |you re )?cleared to )?(?:' +
      crossingVerb +
      '|(?:go|proceed|make your way) across) ',
  ),
  hold: /^(?:hold|stop|remain) short (?:of )?/,
};

// Consume one action and its own limit at a time. Comparing a set of runway
// names would also authorize a reordered crossing or an omitted final hold.
function matchesLimits(body: string, actions: SurfaceAction[]) {
  let rest = body;
  for (const [index, step] of actions.entries()) {
    if (step.action !== 'cross' && step.action !== 'hold') return false;
    if (index) rest = rest.replace(/^(?:and then|and|then|but) /, '');
    rest = requestBody(rest);
    const verb = surface[step.action].exec(rest);
    if (!verb) return false;
    const location = limit.exec(rest.slice(verb[0].length));
    if (!location || runwayId(location) !== step.runway) return false;
    rest = rest.slice(verb[0].length + location[0].length).trimStart();
  }
  return !rest;
}

export function supportsTowerProposal(body: string, proposal: ParsedClearance) {
  if (proposal.pace || proposal.actions?.some(({ expedite }) => expedite))
    return false;
  const verb = proposal.action && clearances[proposal.action];
  if (verb) return matchesClearance(body, proposal, verb);
  return !!proposal.actions && matchesLimits(body, proposal.actions);
}

export function taxiEvidence(body: string) {
  const routeFirst =
    /^(?:take|use|taxi (?:along|on|using)) (.+?) (?:to|for) (.+)$/.exec(body);
  if (routeFirst)
    return taxiParts('taxi to ' + routeFirst[2] + ' via ' + routeFirst[1]);
  const targetFirst =
    /^(?:for |to )?((?:runway|rwy) .+?) (?:taxi|proceed) (?:via|using|on|along) (.+)$/.exec(
      body,
    );
  if (targetFirst)
    return taxiParts('taxi to ' + targetFirst[1] + ' via ' + targetFirst[2]);
  const taxi = body
    .replace(
      /^(?:start taxiing|taxi out|proceed|make your way) (?=to |via )/,
      'taxi ',
    )
    .replace(
      /^(taxi(?: to .+?)?) (?:by way of|over|along|using|on) /,
      '$1 via ',
    );
  return taxiParts(taxi);
}
