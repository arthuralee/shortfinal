import { parseCallsign, radioCarrierAliases } from '../aircraft/identity.ts';
import {
  groundRoutePattern,
  spokenGroundRoute,
} from '../radio/phraseology/ground-radio.ts';
import {
  RADIO_DIGITS,
  radioPair,
  sayCall,
  spokenTaxiway,
} from '../radio/phraseology/radio-performance.ts';

export interface ReadbackContext {
  callsign: string;
  taxiRoute?: string;
  taxiway?: string;
  trafficCallsign?: string;
  departureEntry?: string;
}

const tokens = (text: string) =>
  text.match(/[0-9]+(?:\.[0-9]+)?|[\p{L}\p{M}]+|[^\s,.;:!?"'’“”()\-–—]/gu) ??
  [];
const lower = (word: string) => word.toLowerCase();
const literal = (word: string) =>
  lower(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const choices = (values: string[]) => {
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0] : `(?:${distinct.join('|')})`;
};
const spellings = (word: string) =>
  choices([literal(word), literal(word.replace(/([a-z])(?=[A-Z])/g, '$1 '))]);
const phrase = (text: string) => tokens(text).map(literal).join(' ');

const digitValues = new Map([
  ...RADIO_DIGITS.map((word, value): [string, string] => [word, String(value)]),
  ['oh', '0'],
  ['niner', '9'],
]);
const digit = (word: string) =>
  /^[0-9]+$/.test(word) ? word : digitValues.get(lower(word));

function digitsPattern(digits: string) {
  return choices([
    digits,
    [...digits]
      .map((d) =>
        choices([
          d,
          RADIO_DIGITS[Number(d)],
          ...(d === '0' ? ['oh'] : d === '9' ? ['niner'] : []),
        ]),
      )
      .join(' '),
  ]);
}

function callsignPattern(callsign: string) {
  const call = parseCallsign(callsign);
  if (call.kind === 'registration')
    return choices([
      phrase(callsign),
      phrase(call.registration),
      phrase(sayCall(callsign)),
    ]);
  const { carrier, digits, suffix } = call;
  const names = choices(
    radioCarrierAliases(carrier).flatMap((alias) => {
      const words = tokens(alias);
      return [words.map(spellings).join(' '), words.map(literal).join('')];
    }),
  );
  const number = [digitsPattern(digits)];
  if (digits.length <= 4) {
    // Mixing a spoken pair with loose digits can change the flight number.
    // For example, "twenty eight three" reads as 283.
    const groups =
      digits.length <= 2 ? [digits] : [digits.slice(0, -2), digits.slice(-2)];
    number.push(
      groups
        .map((group) =>
          group.length === 1
            ? digitsPattern(group)
            : choices([group, radioPair(group)]),
        )
        .join(' '),
    );
  }
  if (!suffix) return `${names} ${choices(number)}`;
  const letters = [...suffix].map((letter) =>
    choices([
      lower(letter),
      phrase(spokenTaxiway(letter)),
      ...({ A: ['alpha'], J: ['juliet'], X: ['xray'] }[letter] ?? []),
    ]),
  );
  return `${names} ${choices(number)} ${choices([lower(suffix), letters.join(' ')])}`;
}

function digitRun(words: string[], start: number) {
  let value = '',
    end = start;
  while (end < words.length) {
    const part = digit(words[end]);
    if (!part) break;
    value += part;
    end++;
  }
  return { value, end };
}

const runwaySides: Record<string, string> = {
  left: 'l',
  right: 'r',
  center: 'c',
};
const runwayIntroductions = [
  'runway',
  'visual for',
  'visual',
  'cleared to land',
  'holding short',
  'hold short',
  'line up and wait',
  'cross',
  'crossing',
  'clear of',
];

function runwayAt(words: string[], index: number, entryWords = 0) {
  const { value, end } = digitRun(words, index);
  if (!/^\d{1,2}$/.test(value) || Number(value) < 1 || Number(value) > 36)
    return;
  const side = words[end];
  const fullSide = Object.keys(runwaySides).find(
    (name) => name === side || runwaySides[name] === side,
  );
  const next = end + Number(!!fullSide);
  const takeoff =
    entryWords && words[next] === 'at' ? next + 1 + entryWords : next;
  if (
    !runwayIntroductions.some((intro) => {
      const prefix = intro.split(' ');
      return prefix.every(
        (word, i) => word === words[index - prefix.length + i],
      );
    }) &&
    (index !== 0 ||
      words.slice(takeoff, takeoff + 3).join(' ') !== 'cleared for takeoff')
  )
    return;
  const number = choices([
    digitsPattern(value.padStart(2, '0')),
    digitsPattern(String(Number(value))),
  ]);
  return {
    pattern:
      number +
      (fullSide ? ` ${choices([fullSide, runwaySides[fullSide]])}` : ''),
    end: next,
  };
}

function windAt(words: string[], index: number) {
  if (words[index - 1] !== 'wind') return;
  const direction = digitRun(words, index);
  if (direction.value.length !== 3 || words[direction.end] !== 'at') return;
  const speed = digitRun(words, direction.end + 1);
  if (!speed.value) return;
  const pattern = digitsPattern(speed.value);
  const speedPattern =
    speed.value.length === 2
      ? choices([pattern, radioPair(speed.value)])
      : pattern;
  return {
    pattern: `${digitsPattern(direction.value)} at ${speedPattern}`,
    end: speed.end,
  };
}

function frequencyAt(words: string[], index: number) {
  const decimal = /^(\d{3})\.(\d{1,3})$/.exec(words[index]);
  const integer = decimal
    ? { value: decimal[1], end: index + 1 }
    : digitRun(words, index);
  if (
    integer.value.length !== 3 ||
    (!decimal && !['point', 'decimal'].includes(words[integer.end]))
  )
    return;
  const fraction = decimal
    ? { value: decimal[2], end: integer.end }
    : digitRun(words, integer.end + 1);
  if (!/^\d{1,3}$/.test(fraction.value)) return;
  const significant = fraction.value.replace(/0+$/, '') || '0';
  const suffixes = Array.from(
    { length: 4 - significant.length },
    (_, i) => significant + '0'.repeat(i),
  );
  return {
    end: fraction.end,
    pattern: choices([
      `${integer.value}\\.${choices(suffixes)}`,
      `${digitsPattern(integer.value)} (?:point|decimal) ${choices(suffixes.map(digitsPattern))}`,
    ]),
  };
}

export function compileReadbackValidation(
  text: string,
  context?: ReadbackContext,
) {
  const approved = tokens(text);
  const words = approved.map(lower);
  const calls = [context?.callsign, context?.trafficCallsign]
    .flatMap((name) =>
      name
        ? [
            {
              pattern: callsignPattern(name),
              words: tokens(sayCall(name)).map(lower),
            },
          ]
        : [],
    )
    .sort((a, b) => b.words.length - a.words.length);
  const routeName =
    context?.taxiway ?? context?.departureEntry ?? context?.taxiRoute;
  const route = routeName && {
    pattern: groundRoutePattern(routeName),
    words: tokens(spokenGroundRoute(routeName)).map(lower),
  };
  const routeIntro = context?.taxiway
    ? 'taxiway'
    : context?.departureEntry
      ? 'at'
      : 'via';
  const entryWords = routeIntro === 'at' && route ? route.words.length : 0;
  const parts: string[] = [];
  for (let index = 0; index < words.length;) {
    const callsign = calls.find((call) =>
      call.words.every((word, offset) => word === words[index + offset]),
    );
    const taxiways =
      route &&
      words[index - 1] === routeIntro &&
      route.words.every((word, offset) => word === words[index + offset])
        ? { pattern: route.pattern, end: index + route.words.length }
        : undefined;
    const part = callsign
      ? { pattern: callsign.pattern, end: index + callsign.words.length }
      : (taxiways ??
        runwayAt(words, index, entryWords) ??
        windAt(words, index) ??
        frequencyAt(words, index));
    parts.push(part?.pattern ?? spellings(approved[index]));
    index = part?.end ?? index + 1;
  }
  const expected = new RegExp(`^${parts.join(' ')}$`);
  return (transcript: string) =>
    transcript.length <= 4 * text.length + 64 &&
    expected.test(tokens(transcript).map(lower).join(' '));
}
