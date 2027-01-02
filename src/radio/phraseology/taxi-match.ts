import {
  radioDigitWords,
  radioPair,
  spokenTaxiway,
} from './radio-performance.ts';
import { groundRouteTaxiways } from './taxi-request.ts';
import type { RadioMission } from '../../scenarios/radio.ts';

export function firstTaxiCrossing(
  mission: RadioMission,
  id: string,
  destination?: string,
) {
  // Arrival crossings are indexed by runway exit, not by the route to parking.
  if (!destination || !mission.fleet[id] || mission.fleet[id].arrival) return;
  const permission = mission.groundRadio?.get(id);
  return permission?.crossings[permission.routes.indexOf(destination)]?.[0];
}

function groundRouteWithoutQueue(route: string, queueTaxiway: string) {
  const taxiways = groundRouteTaxiways(route);
  if (taxiways.length > 1 && taxiways.at(-1) === queueTaxiway)
    return taxiways.slice(0, -1).join(' ');
}

function matchesGroundRoute(route: string, heard: string) {
  return new RegExp('^' + groundRoutePattern(route) + '$').test(heard);
}

export function groundRoutePattern(route: string) {
  return groundRouteTaxiways(route).map(taxiwayDesignator).join(routeSeparator);
}

const routeSeparator = ' (?:(?:via|and|then) )?';

function taxiwayDesignator(taxiway: string) {
  const [, letters, digits] = /^([A-Z]+)([0-9]*)$/.exec(taxiway) ?? [];
  if (!letters) return '(?!)';
  const spoken = [...letters]
    .map((letter) => {
      const word = spokenTaxiway(letter).toLowerCase();
      const aliases: Record<string, string[]> = {
        A: ['alpha'],
        J: ['juliet'],
        X: ['xray', 'x ray'],
      };
      return (
        '(?:' +
        [
          word.replace('-', ' '),
          letter.toLowerCase(),
          ...(aliases[letter] ?? []),
        ].join('|') +
        ')'
      );
    })
    .join(' ');
  const prefix = '(?:' + letters.toLowerCase() + '|' + spoken + ')';
  if (!digits) return prefix;
  const name = [digits, radioDigitWords(digits)];
  if (digits.length === 2 && digits[0] !== '0') name.push(radioPair(digits));
  return prefix + ' *(?:' + name.join('|') + ')';
}

// Keep the named endpoints and consume every spoken designator in order.
// Distinct interpretations of the words can denote different constraints.
function connectorMatches(route: string, heard: string) {
  const taxiways = groundRouteTaxiways(route);
  const patterns = taxiways.map(
    (name) => new RegExp('^' + taxiwayDesignator(name) + '(?= |$)'),
  );
  const separator = new RegExp('^' + routeSeparator);
  const memo = new Map<string, string[]>();
  function match(index: number, remaining: string): string[] {
    if (index === taxiways.length) return remaining ? [] : [''];
    const key = index + ':' + remaining;
    const previous = memo.get(key);
    if (previous) return previous;
    const name = patterns[index].exec(remaining)?.[0];
    const written = name
      ? match(
          index + 1,
          remaining.slice(name.length).replace(separator, ''),
        ).map((tail) => (tail ? taxiways[index] + ' ' + tail : taxiways[index]))
      : [];
    if (index > 0 && index < taxiways.length - 1)
      written.push(...match(index + 1, remaining));
    const matches = [...new Set(written)].slice(0, 2);
    memo.set(key, matches);
    return matches;
  }
  return match(0, heard);
}

export function matchGroundRoute(
  route: string,
  heard: string,
  queueTaxiway: string | undefined,
  canInferConnectors: boolean,
  queueSpokenSeparately = false,
) {
  if (matchesGroundRoute(route, heard)) return { spoken: route, exact: true };
  const shortened =
    queueTaxiway && groundRouteWithoutQueue(route, queueTaxiway);
  const matchesShortened = shortened && matchesGroundRoute(shortened, heard);
  if (matchesShortened && queueSpokenSeparately)
    return { spoken: shortened, exact: true };
  const matches = canInferConnectors ? connectorMatches(route, heard) : [];
  if (matchesShortened) matches.push(shortened);
  if (matches.length)
    return {
      spoken: new Set(matches).size === 1 ? matches[0] : undefined,
      exact: false,
      omittedQueueOnly: !!matchesShortened,
    };
}
