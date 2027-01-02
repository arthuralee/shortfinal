import { parseCallsign, radioCarrierAliases } from '../../aircraft/identity.ts';
import { resolveTaxi, taxiParts } from './taxi-radio.ts';
import { matchGroundRoute } from '../../radio/phraseology/ground-radio.ts';
import {
  radioCallPattern,
  taxiwayId,
} from '../../radio/phraseology/radio-performance.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import type {
  Aircraft,
  CommandOption,
  ParsedClearance,
  Shift,
} from '../types.ts';

export function conditionalTaxiWords(rest: string) {
  const match =
    /^(?:give way to|pass behind|yield to) (.+?) (?:and )?then continue via (.+)$/.exec(
      rest,
    ) ?? /^after (.+?) continue via (.+)$/.exec(rest);
  if (match) return { traffic: match[1], via: match[2] };
  const before =
    /^(?:give way to|pass behind|yield to) (.+?) (?:and )?then ((?:runway|rwy|taxi) .+)$/.exec(
      rest,
    );
  if (before) return { traffic: before[1], route: before[2] };
  const behind = /^(.+?) (?:and )?sequence behind (.+)$/.exec(rest);
  if (behind) return { route: behind[1], traffic: behind[2] };
  const junction =
    /^(?:(.+?) )?at (?:taxiway )?(.+?) (?:give way to|yield to|pass behind) (.+)$/.exec(
      rest,
    );
  if (junction)
    return {
      route: junction[1],
      yieldAt: taxiwayId(junction[2]),
      traffic: junction[3],
    };
}

// Resolve relative traffic from the addressed cockpit. A matching heading
// alone cannot identify an aircraft that is stopped or already going away.
function trafficDescription(own: Aircraft, p: Aircraft, words: string) {
  const side = /^(.*) (?:coming from|off) (?:your |the )?(left|right)$/.exec(
    words,
  );
  const opposite = /^opposite direction (.+)$/.exec(words);
  if (!side && !opposite) return words;
  if (p.groundSpeed < 0.5) return;
  const dx = p.x - own.x,
    dz = p.z - own.z;
  const forward = dx * Math.cos(own.heading) + dz * Math.sin(own.heading);
  const relative = p.heading - own.heading;
  if (opposite)
    return forward > 0 && Math.cos(relative) < -Math.cos(Math.PI / 6)
      ? opposite[1]
      : undefined;
  const lateral = dz * Math.cos(own.heading) - dx * Math.sin(own.heading);
  const sign = side![2] === 'right' ? 1 : -1;
  if (lateral * sign > 5 && Math.sin(relative) * sign < -0.25) return side![1];
}

function describesTraffic(
  own: Aircraft,
  p: Aircraft,
  words: string,
  atJunction: boolean,
) {
  if (radioCallPattern(p.callsign).exec(words)?.[0] === words) return true;
  if (
    atJunction &&
    /^(?:the )?company(?: (?:73|seven three|737|seven three seven))?$/.test(
      words,
    )
  ) {
    const self = parseCallsign(own.callsign);
    const target = parseCallsign(p.callsign);
    return (
      self.kind === 'airline' &&
      target.kind === 'airline' &&
      self.carrier === target.carrier &&
      (words.endsWith('company') || /^B(?:73[0-9]|3[789X]M)$/.test(p.type))
    );
  }
  if (!atJunction && !words.startsWith('the ')) return false;
  const description = trafficDescription(own, p, words.replace(/^the /, ''));
  if (!description) return false;
  if (description === 'crj') return /^CRJ[0-9]$/.test(p.type);
  const call = parseCallsign(p.callsign);
  return (
    call.kind === 'airline' &&
    radioCarrierAliases(call.carrier).some(
      (alias) => alias.toLowerCase() === description,
    )
  );
}

export function parseConditionalTaxi(
  rest: string,
  p: Aircraft,
  planes: Shift['planes'],
  mission: Mission,
  choices: CommandOption[],
): ParsedClearance | undefined {
  const words = conditionalTaxiWords(rest);
  if (!words) return;
  const targets = Object.values(planes).filter(
    (other) =>
      other.id !== p.id &&
      other.controller !== 'departure' &&
      other.phase !== 'parked' &&
      other.phase !== 'departed' &&
      describesTraffic(p, other, words.traffic, !!words.yieldAt),
  );
  if (targets.length !== 1 || !mission.assignments.has(targets[0].id))
    return {
      error: 'Say again the full callsign of the traffic to pass behind.',
    };
  if (words.via === undefined) {
    const parts = words.route && taxiParts(words.route);
    const via =
      parts && parts.via && !parts.holdRunway
        ? resolveTaxi(parts, p, choices, mission)
        : undefined;
    const destination = words.route
      ? via?.destination
      : !p.groundRequest &&
        (p.taxiRoute ?? mission.groundRadio.get(p.id)?.defaultRoute);
    if (!destination || words.yieldAt === '')
      return { error: 'Say again the taxi route and where to give way.' };
    return {
      id: p.id,
      action: 'taxiAfter',
      destination,
      trafficId: targets[0].id,
      ...(words.yieldAt ? { yieldAt: words.yieldAt } : {}),
    };
  }
  const destination = continuationRoute(p, mission, choices, words.via);
  if (!destination)
    return { error: 'Say again the complete taxi route after traffic.' };
  return {
    id: p.id,
    action: 'taxiAfter',
    trafficId: targets[0].id,
    destination,
  };
}

function continuationRoute(
  p: Aircraft,
  mission: Mission,
  choices: CommandOption[],
  via: string,
) {
  const permission = mission.groundRadio.get(p.id);
  const routes = new Set<string>();
  for (const option of choices) {
    if (
      !('action' in option) ||
      !['taxi', 'reviseTaxi'].includes(option.action)
    )
      continue;
    if (option.destination) routes.add(option.destination);
  }
  const current = p.taxiRoute ?? permission?.defaultRoute;
  if (current && !p.groundRequest) routes.add(current);
  const matches = [...routes].filter(
    (route) => matchGroundRoute(route, via, undefined, false)?.exact,
  );
  if (matches.length === 1) return matches[0];
}

export function taxiTurn(rest: string) {
  const turn =
    /^(?:turn )?(left|right) (?:on|onto|at) (?:taxiway )?(.+)$/.exec(rest) ??
    /^(?:let ?s go )?(left|right) turn (?:(?:on|onto|at) )?(?:taxiway )?(.+)$/.exec(
      rest,
    );
  if (turn) return { direction: turn[1], via: turn[2] };
}

export const groundVerbs: [RegExp, string][] = [
  [
    /^disregard (?:(?:my|the) )?last (?:transmission|instruction|clearance)$/,
    'disregardGround',
  ],
  [/^(?:hold(?: taxi| position)|stop(?: taxi| taxiing))$/, 'holdTaxi'],
  [/^(?:(?:continue|resume) taxi(?:ing)?)$/, 'resumeTaxi'],
  [/^hold pushback$/, 'holdPushback'],
  [
    /^(?:release pushback|pushback approved|(?:approved|cleared) (?:for )?pushback)$/,
    'releasePushback',
  ],
];

export const trafficVerb = /^(follow|give way to|yield to|pass behind) (.+)$/;

export function matchesTurn(
  option: CommandOption,
  turn: { direction: string; via: string },
) {
  if (!('action' in option)) return false;
  const name = taxiwayId(turn.via);
  if (
    option.action !== 'reviseTaxi' ||
    option.turn?.direction !== turn.direction
  )
    return false;
  if (option.turn.taxiway === name) return true;
  return (
    option.via?.startsWith(option.turn.taxiway + ' ') &&
    matchGroundRoute(option.via, turn.via, undefined, false)?.exact
  );
}
