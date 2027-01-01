import type { Mission } from '../scenarios/scenario.ts';
import { parsePilotQuery } from '../radio/phraseology/pilot-conversation.ts';
import { groundPhrase, correctedTaxi } from './ground/ground-phrase.ts';
import { embeddedInstruction } from '../radio/phraseology/embedded-instruction.ts';
import {
  groundPilotMessage,
  groundReadbackKey,
} from '../radio/phraseology/ground-radio.ts';
import { towerTransfer } from '../radio/phraseology/tower-transfer.ts';
import { pilotMessage } from '../radio/phraseology/pilot-radio.ts';
import { crossingPosition } from '../radio/phraseology/reports.ts';
import {
  taxiParts,
  resolveTaxi,
  runwayFirstTaxi,
  revisionIntent,
} from './ground/taxi-radio.ts';
export { taxiParts, resolveTaxi, taxiRouteMatch } from './ground/taxi-radio.ts';
import { taxiCheckInPosition } from './ground/taxi-position.ts';
import { groundPaceOrder } from './ground/pace-radio.ts';
import {
  conditionalTaxiWords,
  parseConditionalTaxi,
  taxiTurn,
  trafficVerb,
  matchesTurn,
} from './ground/moving-radio.ts';
import { activeDepartureEntry } from '../radio/phraseology/departure-entry.ts';
import {
  radioCallPattern,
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

export function groundAddress(
  text: string,
  planes: Shift['planes'],
  mission: Mission,
  frequency: Frequency = 'ground',
): { p: Aircraft; rest: string } | { error: string } {
  if (text.length > 600 || /[?？\/／]/.test(text))
    return { error: 'Say again with one Ground instruction.' };
  const s = groundWords(text);
  const stations = ['', mission.airport.city, mission.airport.code].map(
    (name) => words(name + ' ' + frequency),
  );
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
    const rest = groundPhrase(
      name ? body.slice(name.length).trimStart() : body,
    );
    if (
      first.start === 0 &&
      mission.assignments.has(first.p.id) &&
      mission.assignments.has(second.p.id) &&
      ((second.end === transmission.length &&
        trafficVerb.exec(rest)?.[2] === transmission.slice(second.start)) ||
        conditionalTaxiWords(rest)?.traffic ===
          transmission.slice(second.start, second.end))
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
    rest: groundPhrase(
      followingStation
        ? instruction.slice(followingStation.length).trimStart()
        : instruction,
    ),
  };
}

export function parseGround(
  text: string,
  planes: Shift['planes'],
  mission: Mission,
  options: (p: Aircraft) => CommandIntent[],
): ParsedClearance {
  const conversation = parsePilotQuery(text, (line) =>
    groundAddress(line, planes, mission),
  );
  if (conversation) return conversation;
  function parseWhole(line: string) {
    const address = groundAddress(line, planes, mission);
    if ('error' in address) return address;
    const { p, rest } = address;
    // Recognize a valid early taxi clearance for a pilot refusal. Keep
    // non-executable routes out of the menu and controller hints.
    if (p.taxiReadyAt !== undefined) {
      const routes = mission.groundRadio.get(p.id)?.routes ?? [];
      return groundInstruction(
        rest,
        p,
        mission,
        routes.map((destination) => ({ action: 'taxi', destination })),
      );
    }
    const choices = options(p);
    return (
      correctedTaxi(rest, (clause) =>
        groundInstruction(clause, p, mission, choices),
      ) ??
      parseConditionalTaxi(rest, p, planes, mission, choices) ??
      groundInstruction(rest, p, mission, choices)
    );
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
  const turn = taxiTurn(rest);
  const revision =
    /^(?:revised taxi instructions?|amend(?:ed)? taxi (?:instructions?|route)|continue(?= via )) (.+)$/.exec(
      rest,
    );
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
    intent = revisionIntent(
      options.filter((option) => matchesTurn(option, turn)),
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
    intent = transfer;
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
          holdRunway: intent.holdRunway,
          trafficId: intent.trafficId,
          yieldAt: intent.yieldAt,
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
      crossingPosition(p, radio),
    );
    return call ? { ...call, frequency: 'tower' } : undefined;
  }
  if (p.controller !== 'ground' || !p.groundRequest) return;
  if (p.taxiReadyAt !== undefined)
    return (
      groundPilotMessage(
        { id: p.id, radio: 'groundWeights', rwy: p.rwy },
        mission,
      ) ?? undefined
    );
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
        position: taxiCheckInPosition(p, mission),
        rwy: p.groundRequest === 'taxi' ? p.rwy : target,
      },
      mission,
    ) ?? undefined
  );
}
