import {
  operators,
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
const radioNumber = new RegExp(
  '\\d|\\b(?:' +
    [
      ...RADIO_DIGITS,
      ...RADIO_TEENS,
      ...RADIO_TENS.slice(2),
      'niner',
      'nineer',
      'tree',
      'fife',
      'wun',
      'won',
      'fourty',
      'hundred',
      'thousand',
    ].join('|') +
    ')\\b',
  'i',
);
export const containsRadioNumber = (text: string) => radioNumber.test(text);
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
// Without "at" or "on", an arbitrary word can start the next instruction.
export const spokenTaxiwayPattern =
  taxiwayLetter + '(?: ' + taxiwayLetter + ')*' + taxiwaySuffix + '\\b';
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
const callPatterns = new Map<string, RegExp>();

export function radioCallPattern(id: string) {
  let pattern = callPatterns.get(id);
  if (!pattern) {
    pattern = buildCallPattern(id);
    if (callPatterns.size >= 256)
      callPatterns.delete(callPatterns.keys().next().value!);
    callPatterns.set(id, pattern);
  }
  // Each global match needs its own lastIndex, including interleaved previews.
  return new RegExp(pattern);
}

function buildCallPattern(id: string) {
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
  const numberGroups = (digits: string, allowLeadingPair = true): string[] => {
    if (digits.length === 1) {
      return ['(?:' + digits + '|' + digitWord(digits) + ')'];
    }
    const forms = [digits];
    const pair = digits.slice(0, 2);
    const rest = digits.slice(2);
    for (const group of numberGroups(digits.slice(1))) {
      forms.push(numberGroups(digits[0])[0] + ' +' + group);
    }
    if (allowLeadingPair && !pair.startsWith('0')) {
      const spokenPair = radioPair(pair).replace(/^forty/, '(?:forty|fourty)');
      // A spoken tens word binds to a following spoken unit: "twenty eight"
      // is 28, even when followed by another number group.
      const wholeTens = pair.endsWith('0')
        ? '(?! +(?:' + RADIO_DIGITS.slice(1).join('|') + ')\\b)'
        : '';
      forms.push(
        spokenPair +
          wholeTens +
          (rest ? ' +(?:' + numberGroups(rest).join('|') + ')' : ''),
      );
    }
    if (allowLeadingPair && rest)
      forms.push(pair + ' +(?:' + numberGroups(rest).join('|') + ')');
    return forms;
  };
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
    : '';
  // A standalone I can also begin the controller's request. A live flight
  // with the I suffix still matches separately, preserving ambiguity.
  const suffixContinuation =
    '(?! +(?!(?:i +(?:would|d) +like +you +to)\\b)(?:[a-z]|' +
    Object.values(phonetic)
      .map((word) => word.toLowerCase().replace('-', '[- ]?'))
      .join('|') +
    '|alpha|juliet)\\b)';
  const numberContinuation =
    '(?! +(?!(?:for +(?:runway|rwy))\\b)(?:[0-9]+|' +
    RADIO_DIGITS.map((_, i) => digitWord(String(i))).join('|') +
    '|' +
    RADIO_TEENS.join('|') +
    '|' +
    RADIO_TENS.slice(2).join('|') +
    '|fourty)\\b)';
  return new RegExp(
    '\\b' +
      carrier +
      '(?: +flight)?' +
      separator +
      '(?:' +
      numberGroups(n, n.length !== 3).join('|') +
      ')' +
      tail +
      '\\b' +
      suffixContinuation +
      numberContinuation,
    'gi',
  );
}
// Diagnostics only: never use this fragment to select or move an aircraft.
const names = new Map(
  Object.entries(operators).flatMap(([code, name]) =>
    radioCarrierAliases(code).map(
      (alias) => [alias.toLowerCase(), name] as const,
    ),
  ),
);
export const radioCarrierPattern = [...names.keys()]
  .sort((a, b) => b.length - a.length)
  .join('|');
const flightFragment = new RegExp(
  '\\b(' +
    radioCarrierPattern +
    ')(?: +flight)?(?= +|[0-9]) *(.*?)(?=\\b(?:runway|rwy|cleared|clear|line|hold|taxi|contact|switch|continue|go|exit|wind)\\b|$)',
  'g',
);
function heardFlightNumber(text: string) {
  const hits = [...text.matchAll(flightFragment)];
  if (hits.length !== 1) return null;
  const [, carrier, number] = hits[0],
    parts = number.trim().split(/ +/);
  if (!parts[0] || parts.length > 6) return null;
  let digits = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i],
      unit = RADIO_DIGITS.indexOf(p),
      teen = RADIO_TEENS.indexOf(p),
      tens = RADIO_TENS.indexOf(p === 'fourty' ? 'forty' : p);
    if (/^\d{1,5}$/.test(p)) digits += p;
    else if (unit >= 0) digits += unit;
    else if (p === 'oh') digits += '0';
    else if (p === 'niner' || p === 'nineer') digits += '9';
    else if (teen >= 0) digits += 10 + teen;
    else if (tens >= 2) {
      const next = RADIO_DIGITS.indexOf(parts[i + 1]);
      digits += tens * 10 + (next > 0 ? next : 0);
      if (next > 0) i++;
    } else return null;
  }
  // The diagnostic decoder only proposes digits. Require the entire fragment
  // to match a supported callsign form before showing those digits to the player.
  // "twenty eight three" must not be presented as 283, nor repaired to 2083.
  if (digits.length > 5) return null;
  const id = names.get(carrier) + ' ' + digits,
    fragment = carrier + ' ' + number.trim();
  return fragment.match(radioCallPattern(id))?.[0] === fragment ? id : null;
}
export function unknownCallsign(raw: string) {
  const heard = heardFlightNumber(
    raw
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  return {
    error: heard
      ? 'Heard ' +
        heard +
        '. Say again with the full callsign, using individual digits.'
      : 'Say again, with the full callsign using individual digits.',
  };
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
