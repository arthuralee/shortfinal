import type { Mission } from '../scenarios/scenario.ts';
import {
  groundPilotMessage,
  groundReadbackKey,
  groundRoutePattern,
} from '../radio/phraseology/ground-radio.ts';
import { pilotMessage } from '../radio/phraseology/pilot-radio.ts';
import {
  radioCallPattern,
  radioDigitWords,
  taxiwayId,
} from '../radio/phraseology/radio-performance.ts';
import { runwayId, runwayLexeme } from '../radio/phraseology/runways.ts';
import type {
  Aircraft,
  CommandIntent,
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
const isLive = (p: Aircraft) =>
  !['parked', 'departed'].includes(p.phase) && p.controller !== 'departure';

function taxiIntent(rest: string, p: Aircraft, choices: CommandIntent[]) {
  const [, target, via] =
    rest.match(/^taxi(?: (?:to )?(?!via )(.+?))?(?: via (.+))?$/) ?? [];
  if (target) {
    const matches = target.match(runway);
    const toParking = /^(?:the )?(?:gate|stand|parking|ramp)$/.test(target);
    const gate = target.replace(/^(?:gate|stand) /, '');
    const assignedGate = p.arrivalGate?.gate?.toLowerCase();
    if (
      p.arrival
        ? !toParking &&
          (!assignedGate || taxiwayId(gate) !== assignedGate.toUpperCase())
        : !matches || runwayId(matches) !== p.rwy
    )
      return { error: 'Unable. That is not my assigned taxi destination.' };
  }
  if (!via) return { action: 'taxi' };
  const matched = choices.filter(
    (intent) =>
      'action' in intent &&
      intent.action === 'taxi' &&
      intent.destination &&
      new RegExp('^' + groundRoutePattern(intent.destination) + '$').test(via),
  );
  if (matched.length !== 1)
    return {
      error:
        'Say again the taxi route. That route is unavailable or ambiguous.',
    };
  return matched[0];
}

const groundVerbs: [RegExp, string][] = [
  [/^(?:hold(?: taxi| position)|stop(?: taxi| taxiing))$/, 'holdTaxi'],
  [/^(?:(?:continue|resume) taxi(?:ing)?)$/, 'resumeTaxi'],
  [/^hold pushback$/, 'holdPushback'],
  [
    /^(?:release pushback|pushback approved|(?:approved|cleared) (?:for )?pushback)$/,
    'releasePushback',
  ],
];

function contactTower(instruction: string, frequency: string) {
  const contact = instruction.match(
    /^(?:contact|switch to|over to) tower(?: (?:on )?(.+))?$/,
  );
  if (!contact) return false;
  if (!contact[1]) return true;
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
  ).test(contact[1]);
}

export function parseGround(
  text: string,
  planes: Shift['planes'],
  mission: Mission,
  options: (p: Aircraft) => CommandIntent[],
): ParsedClearance {
  if (text.length > 600 || /[?？]/.test(text))
    return { error: 'Say again with one Ground instruction.' };
  const s = words(
    text
      .replace(/(\d)\.(?=\d)/g, '$1 point ')
      .replace(/(?<!\d)\.(?=\d)/g, 'point '),
  );
  const stations = [
    'ground',
    words(mission.airport.city + ' Ground'),
    words(mission.airport.code + ' Ground'),
  ];
  const station = stations.find((name) => s.startsWith(name + ' '));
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
  if (ids.size > 1)
    return { error: 'Say again. More than one callsign was heard.' };
  if (!hits.length) return { error: 'Say again the full callsign.' };
  const { p } = hits[0];
  if (!mission.assignments.has(p.id))
    return { error: 'Say again the full callsign.' };
  if (
    hits.length !== 1 ||
    (hits[0].start !== 0 && hits[0].end !== transmission.length)
  )
    return { error: 'Say again with one full callsign at the start or end.' };
  const hit = hits[0];
  const rest = transmission
    .slice(0, hit.start)
    .concat(transmission.slice(hit.end))
    .trim();
  const choices = options(p);
  let intent: ParsedClearance = {};
  if (/^taxi(?:$| )/.test(rest)) {
    intent = taxiIntent(rest, p, choices);
  } else if (rest.startsWith('cross ')) {
    const target = rest
      .slice(6)
      .replace(/^inactive /, '')
      .match(runway);
    if (!target) return { id: p.id, error: 'Say again the crossing runway.' };
    intent = { action: 'crossInactive', runway: runwayId(target) };
  } else if (contactTower(rest, mission.airport.frequency)) {
    intent = { action: 'contactTower' };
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
      ((intent.action === 'taxi' && intent.destination === undefined) ||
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
  const radio = groundReadbackKey(intent.action);
  if (radio)
    return (
      groundPilotMessage(
        {
          id: p.id,
          radio,
          rwy: intent.runway ?? p.rwy,
          destination: intent.destination,
        },
        mission,
      ) ?? undefined
    );
}

export function groundCheckIn(
  p: Aircraft,
  mission: Mission,
): ShiftEvent | undefined {
  const target = p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy;
  if (p.controller === 'tower') {
    const radio =
      p.arrival && p.holdShortRunway
        ? 'requestCrossing'
        : !p.arrival && ['holding', 'holdingCross'].includes(p.phase)
          ? 'departureCheckIn'
          : undefined;
    const call =
      radio &&
      pilotMessage(
        p.id,
        radio,
        p.arrival ? 'ground-return' : undefined,
        target,
        mission,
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
        rwy: p.groundRequest === 'taxi' ? p.rwy : target,
      },
      mission,
    ) ?? undefined
  );
}
