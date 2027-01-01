import type { Mission } from '../../scenarios/scenario.ts';
import {
  matchGroundRoute,
  firstTaxiCrossing,
} from '../../radio/phraseology/taxi-match.ts';
import { taxiwayId } from '../../radio/phraseology/radio-performance.ts';
import { runwayId, runwayLexeme } from '../../radio/phraseology/runways.ts';
import type { Aircraft, CommandOption, ParsedClearance } from '../types.ts';

const runway = new RegExp('^(?:runway |rwy )?' + runwayLexeme + '$');
export const runwayFirstTaxi = /^((?:runway|rwy) .+?) taxi(?: via (.+))?$/;
const holdShort = new RegExp(
  ' (?:and )?hold short (?:of )?(?:(?:runway|rwy) )?' + runwayLexeme + '$',
);

export function taxiParts(rest: string) {
  const hold = rest.match(holdShort);
  if (hold) rest = rest.slice(0, hold.index);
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
  const route = entryAfterVia ? entryAfterVia[1] : via;
  return {
    holdRunway: hold ? runwayId(hold) : undefined,
    target: entryAtTarget ? entryAtTarget[1] : target,
    // Preserve the boundary between designators, including Alpha and Alpha One.
    via: route?.replace(/ (?:and then|(?:and )?let ?s go) /g, ' then '),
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
  const intent = resolveRoute(parts, p, choices, mission);
  if (intent.error || !parts.holdRunway) return intent;
  if (
    intent.action !== 'taxi' ||
    !parts.via ||
    firstTaxiCrossing(mission, p.id, intent.destination) !== parts.holdRunway
  )
    return {
      clarification: 'verifyRunway',
      error:
        'Unable. Say again the taxi route and first runway to hold short of.',
    };
  return { ...intent, holdRunway: parts.holdRunway };
}

function taxiTargetError(
  p: Aircraft,
  target: string,
): ParsedClearance['clarification'] {
  if (!p.arrival) {
    const matches = target.match(runway);
    if (!matches) return 'verifyTaxiRoute';
    return runwayId(matches) === p.rwy ? undefined : 'verifyRunway';
  }
  if (/^(?:the )?(?:gate|stand|parking|ramp)$/.test(target)) return;
  const gate = target.replace(/^(?:the )?(?:gate|stand) /, '');
  const assignedGate = p.arrivalGate?.gate;
  if (!assignedGate || taxiwayId(gate) !== assignedGate.toUpperCase())
    return 'verifyTaxiRoute';
}

function resolveRoute(
  parts: NonNullable<ReturnType<typeof taxiParts>>,
  p: Aircraft,
  choices: CommandOption[],
  mission: Mission,
): ParsedClearance {
  const { target, via, entry } = parts;
  const clarification = target && taxiTargetError(p, target);
  if (clarification)
    return {
      clarification,
      error: 'Unable. That is not my assigned taxi destination.',
    };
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
        clarification: 'verifyTaxiRoute',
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
      clarification: 'verifyTaxiRoute',
      error:
        'Say again the taxi route. That route is unavailable or ambiguous.',
    };
  return preferred[0].intent;
}

export function revisionIntent(
  matches: { destination?: string }[],
): ParsedClearance {
  if (matches.length !== 1)
    return {
      clarification: 'verifyTaxiRoute',
      error:
        'Say again the revised taxi route. That route is unavailable or ambiguous.',
    };
  return { action: 'reviseTaxi', destination: matches[0].destination };
}
