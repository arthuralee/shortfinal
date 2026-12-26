import type { Mission } from '../scenarios/scenario.ts';
import { pilotQuery } from '../radio/phraseology/pilot-conversation.ts';
import { operationalInstruction } from '../radio/phraseology/instruction.ts';
import { embeddedInstruction } from '../radio/phraseology/embedded-instruction.ts';
import {
  groundPilotMessage,
  groundReadbackKey,
  matchGroundRoute,
} from '../radio/phraseology/ground-radio.ts';
import { approveBlockedTaxi } from './ground/blocked-taxi-approval.ts';
import { pilotMessage } from '../radio/phraseology/pilot-radio.ts';
import { groundPaceOrder } from './ground/pace-radio.ts';
import { activeDepartureEntry } from '../radio/phraseology/departure-entry.ts';
import {
  radioCallPattern,
  radioDigitWords,
  taxiwayId,
  unknownCallsign,
} from '../radio/phraseology/radio-performance.ts';
import { runwayId, runwayLexeme } from '../radio/phraseology/runways.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandOption,
  Frequency,
  ParsedClearance,
  Shift,
  ShiftEvent,
} from './types.ts';

const runway = new RegExp('^(?:runway |rwy )?' + runwayLexeme + '$');
const runwayFirstTaxi = /^((?:runway|rwy) .+?) taxi(?: via (.+))?$/;
const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
export const groundWords = (text: string) =>
  words(
    text
      .replace(/(\d)\.(?=\d)/g, '$1 point ')
      .replace(/(?<!\d)\.(?=\d)/g, 'point '),
  );
const isLive = (p: Aircraft) =>
  !['parked', 'departed'].includes(p.phase) && p.controller !== 'departure';

export function taxiParts(rest: string) {
  const trailingTarget = rest.match(/^taxi via (.+?) to (.+)$/);
  const match = trailingTarget
    ? [rest, trailingTarget[2], trailingTarget[1]]
    : (rest.match(runwayFirstTaxi) ??
      rest.match(
        /^taxi(?: (?:to )?(?!(?:to|via)(?: |$))(.+?))?(?: via (.+))?$/,
      ));
  if (!match) return;
  const [, target, via] = match;
  const entryAtTarget = target?.match(/^(?:(.*?) )?at (.+)$/);
  const entryAfterVia = via?.match(/^(.+?) at (.+)$/);
  if (entryAtTarget && entryAfterVia) return;
  const namedEntry = entryAtTarget?.[2] ?? entryAfterVia?.[2];
  const entry = namedEntry && taxiwayId(namedEntry);
  if (entry === '') return;
  return {
    target: entryAtTarget ? entryAtTarget[1] : target,
    via: entryAfterVia ? entryAfterVia[1] : via,
    entry,
  };
}

export function taxiRouteMatch(
  p: Aircraft,
  mission: Mission,
  route: string,
  via: string,
  entry?: string,
) {
  const permission = mission.groundRadio.get(p.id);
  const routeIndex = permission?.routes.indexOf(route) ?? -1;
  const defaultEntry = permission?.defaultEntry;
  const routeEntry = defaultEntry && route.split(' ').at(-1);
  if (entry && entry !== routeEntry) return;
  // Arrival crossing permissions belong to runway exits, before ramp routing.
  const crossings = p.arrival ? [] : permission?.crossings[routeIndex];
  const queueTaxiway = defaultEntry
    ? (entry ?? defaultEntry)
    : mission.airport.ground?.queueTaxiways?.[p.rwy];
  const match = matchGroundRoute(
    route,
    via,
    p.arrival ? undefined : queueTaxiway,
    crossings !== undefined,
    entry !== undefined,
  );
  // An inferred crossing route still competes with other partial matches.
  if (
    match &&
    !match.exact &&
    crossings?.length &&
    !(defaultEntry && match.omittedQueueOnly)
  )
    return { exact: false, spoken: undefined };
  return match;
}

export function resolveTaxi(
  parts: ReturnType<typeof taxiParts>,
  p: Aircraft,
  choices: CommandOption[],
  mission: Mission,
): ParsedClearance {
  if (!parts) return { error: 'Say again the full taxi instruction.' };
  const { target, via, entry } = parts;
  if (target) {
    const matches = target.match(runway);
    const toParking = /^(?:the )?(?:gate|stand|parking|ramp)$/.test(target);
    const gate = target.replace(/^(?:the )?(?:gate|stand) /, '');
    const assignedGate = p.arrivalGate?.gate?.toLowerCase();
    if (
      p.arrival
        ? !toParking &&
          (!assignedGate || taxiwayId(gate) !== assignedGate.toUpperCase())
        : !matches || runwayId(matches) !== p.rwy
    )
      return { error: 'Unable. That is not my assigned taxi destination.' };
  }
  const revisions = choices
    .filter((c) => 'action' in c)
    .filter((c) => c.action === 'reviseTaxi');
  if (revisions.length) {
    const matching = revisions.filter((option) => {
      if (!via || !option.destination || !option.via) return false;
      const entryName =
        mission.groundRadio.get(p.id)?.defaultEntry &&
        option.destination.split(' ').at(-1);
      if (entry && entryName !== entry) return false;
      return [option.destination, option.via].some((route) => {
        const match = matchGroundRoute(
          route,
          via,
          entry || undefined,
          false,
          !!entry,
        );
        return match?.exact;
      });
    });
    return revisionIntent(matching);
  }
  const routes = choices
    .filter((intent) => 'action' in intent)
    .filter((intent) => intent.action === 'taxi');
  if (!via) {
    const defaultEntry = mission.groundRadio.get(p.id)?.defaultEntry;
    if (entry && !defaultEntry)
      return { error: 'Unable. That runway entry is unavailable.' };
    const selectedEntry = entry ?? defaultEntry;
    const candidates = selectedEntry
      ? routes.filter(
          ({ destination }) => destination?.split(' ').at(-1) === selectedEntry,
        )
      : routes;
    if (!p.arrival && candidates.length > 1)
      return {
        error: 'Say again the taxi route. More than one route is available.',
      };
    if (selectedEntry)
      return (
        candidates[0] ?? { error: 'Unable. That runway entry is unavailable.' }
      );
    return { action: 'taxi' };
  }
  const matched = routes.flatMap((intent) => {
    const match =
      intent.destination &&
      taxiRouteMatch(p, mission, intent.destination, via, entry);
    return match ? [{ intent, ...match }] : [];
  });
  const exact = matched.filter((match) => match.exact);
  const preferred = exact.length ? exact : matched;
  if (preferred.length !== 1 || preferred[0].spoken === undefined)
    return {
      error:
        'Say again the taxi route. That route is unavailable or ambiguous.',
    };
  return preferred[0].intent;
}

function revisionIntent(matches: { destination?: string }[]) {
  if (matches.length !== 1)
    return {
      error:
        'Say again the revised taxi route. That route is unavailable or ambiguous.',
    };
  return { action: 'reviseTaxi', destination: matches[0].destination };
}

const trafficVerb = /^(follow|give way to|yield to) (.+)$/;
const groundVerbs: [RegExp, string][] = [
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

function towerTransfer(instruction: string, frequency: string) {
  const match =
    /^(contact|switch to|over to|monitor) tower(?: (?:on )?(.+))?$/.exec(
      instruction,
    );
  if (!match || (match[2] && !matchesFrequency(match[2], frequency))) return;
  return match[1] === 'monitor' ? 'monitorTower' : 'contactTower';
}

function matchesFrequency(spoken: string, frequency: string) {
  const [, whole, fraction] = /^(\d{3})\.(\d{1,3})$/.exec(frequency) ?? [];
  if (!whole || !fraction) return false;
  const significant = fraction.replace(/0+$/, '') || '0';
  const decimals = Array.from({ length: 4 - significant.length }, (_, i) =>
    significant.padEnd(significant.length + i, '0'),
  );
  const suffix = decimals
    .flatMap((digits) => [digits, radioDigitWords(digits)])
    .join('|');
  return new RegExp(
    '^(?:(?:' +
      whole +
      '|' +
      radioDigitWords(whole) +
      ') )?(?:point|decimal) (?:' +
      suffix +
      ')$',
  ).test(spoken);
}

export function groundAddress(
  text: string,
  planes: Shift['planes'],
  mission: Pick<Mission, 'airport' | 'assignments'>,
  frequency: Frequency = 'ground',
): { p: Aircraft; rest: string } | { error: string } {
  if (text.length > 600 || /[?？\/／]/.test(text))
    return { error: 'Say again with one Ground instruction.' };
  const s = groundWords(text);
  const stations = [
    frequency,
    words(mission.airport.city + ' ' + frequency),
    words(mission.airport.code + ' ' + frequency),
  ];
  const stationPrefix = (value: string) =>
    stations.find((name) => value === name || value.startsWith(name + ' '));
  const station = stationPrefix(s);
  const transmission = station ? s.slice(station.length + 1) : s;
  const hits = Object.values(planes)
    .filter(isLive)
    .flatMap((p) =>
      [...transmission.matchAll(radioCallPattern(p.callsign ?? p.id))].map(
        (m) => ({
          p,
          start: m.index,
          end: m.index + m[0].length,
        }),
      ),
    );
  const ids = new Set(hits.map(({ p }) => p.id));
  function trafficAddress() {
    if (ids.size !== 2 || hits.length !== 2) return;
    const [first, second] = hits.toSorted((a, b) => a.start - b.start);
    const body = transmission.slice(first.end).trimStart();
    const name = !station && stationPrefix(body);
    const rest = operationalInstruction(
      name ? body.slice(name.length).trimStart() : body,
    );
    if (
      first.start === 0 &&
      second.end === transmission.length &&
      mission.assignments.has(first.p.id) &&
      mission.assignments.has(second.p.id) &&
      trafficVerb.exec(rest)?.[2] === transmission.slice(second.start)
    )
      return { p: first.p, rest };
  }
  if (ids.size > 1)
    return (
      trafficAddress() ?? {
        error: 'Say again. More than one callsign was heard.',
      }
    );
  if (!hits.length) return unknownCallsign(transmission);
  const { p } = hits[0];
  if (!mission.assignments.has(p.id))
    return { error: 'Say again the full callsign.' };
  if (
    hits.length !== 1 ||
    (hits[0].start !== 0 && hits[0].end !== transmission.length)
  )
    return { error: 'Say again with one full callsign at the start or end.' };
  const hit = hits[0];
  const instruction = transmission
    .slice(0, hit.start)
    .concat(transmission.slice(hit.end))
    .trim();
  const followingStation =
    !station && hit.start === 0 ? stationPrefix(instruction) : undefined;
  return {
    p,
    rest: operationalInstruction(
      followingStation
        ? instruction.slice(followingStation.length).trimStart()
        : instruction,
    ),
  };
}

export function parsePilotQuery(
  text: string,
  planes: Shift['planes'],
  mission: Mission,
  station: Frequency,
): ParsedClearance | undefined {
  if (
    !/\b(?:say (?:again|(?:your )?position)|stand ?by|ready for immediate)\b/i.test(
      text,
    )
  )
    return;
  const address = groundAddress(
    text.replace(/[?？]+\s*$/, ''),
    planes,
    mission,
    station,
  );
  if ('error' in address) return address;
  const query = pilotQuery(address.rest);
  return query
    ? { id: address.p.id, pilotQuery: query }
    : { error: 'Say again with one complete request.' };
}

export function parseGround(
  text: string,
  planes: Shift['planes'],
  mission: Mission,
  options: (p: Aircraft) => CommandIntent[],
): ParsedClearance {
  const conversation = parsePilotQuery(text, planes, mission, 'ground');
  if (conversation) return conversation;
  function parseWhole(line: string) {
    const address = groundAddress(line, planes, mission);
    if ('error' in address) return address;
    const { p, rest } = address;
    return groundInstruction(rest, p, mission, options(p));
  }
  const result = parseWhole(text);
  return result.error
    ? (embeddedInstruction(text, planes, parseWhole) ?? result)
    : result;
}

export function groundInstruction(
  rest: string,
  p: Aircraft,
  mission: Mission,
  choices: CommandOption[],
): ParsedClearance {
  let intent: ParsedClearance = {};
  const options = choices.filter((c) => 'action' in c);
  const transfer = towerTransfer(rest, mission.airport.frequency);
  const traffic = trafficVerb.exec(rest);
  const hold = /^hold short (?:of )?(?:taxiway )?(.+)$/.exec(rest);
  const turn = /^(?:turn )?(left|right) (?:on|onto|at) (?:taxiway )?(.+)$/.exec(
    rest,
  );
  const revision =
    /^(?:revised taxi instructions?|amend(?:ed)? taxi (?:instructions?|route)) (.+)$/.exec(
      rest,
    );
  const approval = approveBlockedTaxi(rest, p, options);
  if (approval) return approval;
  const paceOrder = groundPaceOrder(rest, p);
  if (paceOrder) return paceOrder;
  if (traffic) {
    const action = traffic[1] === 'follow' ? 'follow' : 'giveWay';
    const targets = options.filter((option) => {
      if (option.action !== action || !option.destination) return false;
      const call = mission.fleet[option.destination]?.callsign;
      const hit = call && radioCallPattern(call).exec(traffic[2]);
      return hit && hit.index === 0 && hit[0] === traffic[2];
    });
    if (targets.length !== 1)
      return {
        id: p.id,
        error: 'Say again. Unable to identify that traffic on our route.',
      };
    intent = { action, destination: targets[0].destination };
  } else if (hold) {
    intent = { action: 'holdShortTaxiway', destination: taxiwayId(hold[1]) };
  } else if (turn) {
    const name = taxiwayId(turn[2]);
    intent = revisionIntent(
      options.filter(
        (o) =>
          o.action === 'reviseTaxi' &&
          o.turn?.direction === turn[1] &&
          o.turn.taxiway === name,
      ),
    );
  } else if (revision) {
    const revised = revision[1].replace(/^via /, 'taxi via ');
    if (!options.some((c) => c.action === 'reviseTaxi'))
      return { id: p.id, error: 'Unable to revise taxi from our position.' };
    intent = resolveTaxi(taxiParts(revised), p, choices, mission);
  } else if (/^taxi(?:$| )/.test(rest) || runwayFirstTaxi.test(rest)) {
    intent = resolveTaxi(taxiParts(rest), p, choices, mission);
  } else if (/^(?:expedite and )?cross /.test(rest)) {
    const crossing = rest.replace(/^expedite and /, '').slice(6);
    const suffix =
      / (?:and )?(?:expedite(?: (?:the )?crossing)?|without delay)$/;
    const expedite = suffix.test(crossing) || rest.startsWith('expedite and ');
    const target = crossing
      .replace(suffix, '')
      .replace(/^inactive /, '')
      .match(runway);
    if (!target) return { id: p.id, error: 'Say again the crossing runway.' };
    intent = {
      action: 'crossInactive',
      runway: runwayId(target),
      ...(expedite ? { pace: 'expedite' } : {}),
    };
  } else if (transfer) {
    intent = { action: transfer };
  } else {
    const verb = groundVerbs.find(([pattern]) => pattern.test(rest));
    if (verb) intent = { action: verb[1] };
  }
  if (intent.error) return { id: p.id, error: intent.error };
  if (!intent.action)
    return { id: p.id, error: 'Say again the full Ground instruction.' };
  const permitted = choices.some(
    (option) =>
      'action' in option &&
      intent.action === option.action &&
      intent.runway === option.runway &&
      ((intent.action === 'taxi' &&
        !p.arrival &&
        intent.destination === undefined) ||
        intent.destination === option.destination),
  );
  if (!permitted)
    return {
      id: p.id,
      error:
        intent.action === 'crossInactive'
          ? 'Unable. This runway is not available for a Ground crossing.'
          : 'Unable to comply with that Ground instruction now.',
    };
  return { id: p.id, ...intent };
}

export function groundReadback(
  p: Aircraft,
  intent: CommandIntent,
  mission: Mission,
): ShiftEvent | undefined {
  if (!('action' in intent)) return;
  const radio = groundReadbackKey(intent.action, intent.pace);
  if (radio)
    return (
      groundPilotMessage(
        {
          id: p.id,
          radio,
          rwy:
            intent.runway ??
            (intent.action === 'groundExpediteCrossing'
              ? p.crossingRunway
              : p.rwy),
          destination: intent.destination,
        },
        mission,
      ) ?? undefined
    );
}

function towerReport(p: Aircraft) {
  if (p.arrival && p.holdShortRunway)
    return ['requestCrossing', 'ground-return'];
  if (p.arrival) return;
  if (p.phase === 'holdingCross' && p.holdShortRunway)
    return ['departureCrossingCheckIn', 'departure-crossing'];
  if (p.phase === 'holding') return ['departureCheckIn'];
}

export function groundCheckIn(
  p: Aircraft,
  mission: Mission,
  preferredRoute?: string,
): ShiftEvent | undefined {
  const target = p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy;
  if (p.controller === 'tower') {
    const report = towerReport(p);
    if (!report) return;
    const [radio, cause] = report;
    const call = pilotMessage(
      p.id,
      radio,
      cause,
      target,
      mission,
      undefined,
      undefined,
      undefined,
      activeDepartureEntry(p, mission, radio, target),
    );
    return call ? { ...call, frequency: 'tower' } : undefined;
  }
  if (p.controller !== 'ground' || !p.groundRequest) return;
  const inactive = mission.groundRadio.get(p.id)?.inactive.includes(target);
  const keys = {
    taxi: 'groundTaxiRequest',
    crossing: inactive ? 'groundCrossingRequest' : 'groundTowerRequest',
    tower: 'groundTowerRequest',
  };
  return (
    groundPilotMessage(
      {
        id: p.id,
        radio: keys[p.groundRequest],
        destination: preferredRoute,
        rwy: p.groundRequest === 'taxi' ? p.rwy : target,
      },
      mission,
    ) ?? undefined
  );
}
