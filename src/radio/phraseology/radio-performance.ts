import {
  parseCallsign,
  radioCarrierName,
  radioCarrierAliases,
} from '../../aircraft/identity.ts';
const phonetic = Object.fromEntries(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter, i) => [
    letter,
    'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'.split(
      ' ',
    )[i],
  ]),
);
export const RADIO_DIGITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
];
const RADIO_TEENS = [
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const RADIO_TENS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];
export const radioDigitWords = (n: string) =>
  [...n].map((d) => RADIO_DIGITS[Number(d)]).join(' ');
const spokenLetters = Object.fromEntries(
  Object.entries(phonetic).map(([letter, word]) => [
    word.toLowerCase().replace('-', ' '),
    letter,
  ]),
);
const letterAliases: Record<string, string> = {
  ...spokenLetters,
  alpha: 'A',
  juliet: 'J',
  xray: 'X',
};
const taxiwayLetter = '(?:' + Object.keys(letterAliases).join('|') + '|[a-z])';
const taxiwayLetters =
  '(?:' + taxiwayLetter + '(?: ' + taxiwayLetter + ')*|[a-z]+)';
const digitWord = '(?:' + RADIO_DIGITS.join('|') + ')';
const taxiwayNumber =
  '(?:(?:' +
  RADIO_TENS.slice(2).join('|') +
  ')(?: ' +
  digitWord +
  ')?|(?:' +
  RADIO_TEENS.join('|') +
  ')|' +
  digitWord +
  '(?: ' +
  digitWord +
  ')*)';
const taxiwaySuffix = '(?: *[0-9]+| ' + taxiwayNumber + ')?';
export const taxiwayPattern = taxiwayLetters + taxiwaySuffix + '\\b';
const taxiwayParts = new RegExp(
  '^(' + taxiwayLetters + ')(?: *([0-9]+)| (' + taxiwayNumber + '))?$',
);
export function taxiwayId(words: string) {
  const match = words.match(taxiwayParts);
  if (!match) return '';
  const [, letters, digits, number] = match;
  const prefix = letters
    .replaceAll('x ray', 'xray')
    .split(' ')
    .map((letter) => letterAliases[letter] ?? letter.toUpperCase())
    .join('');
  if (digits || !number) return prefix + (digits ?? '');
  const [first, next] = number.split(' ');
  const teen = RADIO_TEENS.indexOf(first);
  if (teen >= 0) return prefix + (10 + teen);
  const tens = RADIO_TENS.indexOf(first);
  if (tens >= 2)
    return prefix + (10 * tens + (next ? RADIO_DIGITS.indexOf(next) : 0));
  return (
    prefix +
    number
      .split(' ')
      .map((word) => RADIO_DIGITS.indexOf(word))
      .join('')
  );
}
export function spokenTaxiway(id: string) {
  return [...id]
    .map((ch) => phonetic[ch] ?? RADIO_DIGITS[Number(ch)])
    .join(' ');
}
export const radioPair = (s: string) => {
  const n = Number(s);
  if (n < 10) return radioDigitWords(s); // Keep leading zero(es), e.g. "three zero five".
  if (n < 20) return RADIO_TEENS[n - 10];
  return (
    RADIO_TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + RADIO_DIGITS[n % 10] : '')
  );
};
function spokenNumber(n: string) {
  return n.length <= 2
    ? radioPair(n)
    : n.length <= 4
      ? radioPair(n.slice(0, -2)) + ' ' + radioPair(n.slice(-2))
      : radioDigitWords(n);
}

export function sayCall(id: string) {
  const call = parseCallsign(id);
  if (call.kind === 'registration') return spokenTaxiway(call.registration);
  const suffix = spokenTaxiway(call.suffix);
  return (
    radioCarrierName(call.carrier) +
    ' ' +
    spokenNumber(call.digits) +
    (suffix ? ' ' + suffix : '')
  );
}
export function radioCallPattern(id: string) {
  const call = parseCallsign(id);
  const digitWords: Record<string, string> = {
    0: '(?:zero|oh|o)',
    1: '(?:one|won|wun|wonn)',
    2: '(?:two|too|to)',
    3: '(?:three|tree)',
    4: '(?:four|for)',
    5: '(?:five|fife)',
    8: '(?:eight|ate)',
    9: '(?:nine|niner|nineer|9[- ]?er)',
  };
  const digitWord = (d: string) => digitWords[d] ?? RADIO_DIGITS[Number(d)];
  if (call.kind === 'registration') {
    const parts = [...call.registration].map((ch) => {
      if (/\d/.test(ch)) return '(?:' + ch + '|' + digitWord(ch) + ')';
      const word = phonetic[ch].replace('-', '[- ]?');
      return (
        '(?:' +
        word +
        (ch === 'A' ? '|alpha' : ch === 'J' ? '|juliet' : '') +
        '|' +
        ch +
        ')'
      );
    });
    return new RegExp('\\b' + parts.join('[- ]*') + '\\b', 'gi');
  }
  const { digits: n, suffix: letters } = call;
  const grouped = spokenNumber(n);
  const units = (digits: string) =>
    [...digits].map((d) => '(?:' + d + '|' + digitWord(d) + ')').join(' +');
  // ASR may mix grouped digits with words, e.g. "20 eighty three",
  // "two 17", or "2 one seven"; expand only the exact matching flight.
  const groups =
    n.length > 2 && n.length <= 4
      ? [n.slice(0, -2), n.slice(-2)]
          .map(
            (g) =>
              '(?:' +
              g +
              '|' +
              (g.length === 1 || g.startsWith('0') ? units(g) : radioPair(g)) +
              ')',
          )
          .join(' +')
      : '';
  const carrier =
    '(?:' +
    radioCarrierAliases(call.carrier)
      .map((name) => name.replaceAll(' ', ' *'))
      .join('|') +
    ')';
  const separator = '(?: +|(?=\\d))';
  const tail = letters
    ? [...letters]
        .map((letter) => {
          const word = phonetic[letter].toLowerCase().replace('-', '[- ]?');
          const aliases: Record<string, string> = { A: '|alpha', J: '|juliet' };
          const alternative = aliases[letter] ?? '';
          return (
            ' *(?:' + word + alternative + '|' + letter.toLowerCase() + ')'
          );
        })
        .join('')
    : '(?! +(?:[a-z]|' +
      Object.values(phonetic)
        .map((word) => word.toLowerCase().replace('-', '[- ]?'))
        .join('|') +
      '|alpha|juliet)\\b)';
  const suffix =
    '(?! +(?:[0-9]+|zero|oh|one|two|three|four|five|six|seven|eight|' +
    digitWords[9] +
    ')\\b)';
  const aliases = [...(groups ? [groups] : []), units(n), grouped, n];
  return new RegExp(
    '\\b' +
      carrier +
      '(?: +flight)?' +
      separator +
      '(?:' +
      [...new Set(aliases)].join('|') +
      ')' +
      tail +
      '\\b' +
      suffix,
    'gi',
  );
}
const RADIO_DELIVERY = {
  checkIn:
    'Flat, compact check-in. Keep the identification and position together without a pause.',
  readback:
    'Matter-of-fact, brisk and nearly level. Keep the instruction, runway and callsign together in one breath.',
  clarification:
    'Direct and level. Articulate the detail being checked clearly at the same pace.',
  unable:
    'Firm and level, not alarmed. Attach the callsign without a separate beat.',
  goAround:
    'Prompt and level. Keep the maneuver and callsign together in one breath.',
};
export type RadioStyle = keyof typeof RADIO_DELIVERY;

export function radioPerformance(text: string, body: string) {
  const style = /^(?:go|going) around\b/.test(body)
    ? 'goAround'
    : /^(?:unable|already cleared|stopped on the runway)\b/.test(body)
      ? 'unable'
      : /^(?:say again|confirm cleared)\b/.test(body)
        ? 'clarification'
        : /^(?:visual |departure check-in)/.test(body)
          ? 'checkIn'
          : 'readback';
  return formatRadioPerformance(text, style);
}

export function formatRadioPerformance(text: string, style: RadioStyle) {
  // Keep punctuation in captions/logs but don't ask the synthesizer to pause.
  const spoken = text.replace(/[,.;:]+(?=\s+\S)/g, '');
  return { text: spoken, style, direction: RADIO_DELIVERY[style] };
}
