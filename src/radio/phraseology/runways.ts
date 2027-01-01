import { RADIO_DIGITS } from './radio-performance.ts';

const suffix: Record<string, string> = { L: 'left', R: 'right', C: 'center' };
export function spokenRunway(rwy: string) {
  return [
    RADIO_DIGITS[Number(rwy[0])],
    RADIO_DIGITS[Number(rwy[1])],
    suffix[rwy[2]],
  ]
    .filter(Boolean)
    .join(' ');
}

// A suffix can touch digits (19R), but the R in "niner" belongs to the number.
const digit =
  '(?:[0-9]|(?:' + [...RADIO_DIGITS, 'oh', 'niner'].join('|') + ')\\b)';
export const runwayLexeme =
  '(' +
  digit +
  ' ' +
  digit +
  '|(?:twenty|thirty) ' +
  digit +
  '|[0-9]{2}|' +
  digit +
  '|ten|twenty|thirty) *(left|right|center|l|r|c)?\\b';
export const crossingVerb = '(?:cross|crossway)';
const spokenNumbers: Record<string, string> = {
  oh: '0',
  niner: '9',
  twenty: '2',
  thirty: '3',
  ten: '10',
};
const wholeNumbers: Record<string, string> = { twenty: '20', thirty: '30' };

export function runwayId(match: RegExpMatchArray) {
  const number = match[1]
    .split(' ')
    .map((word) => {
      const index = RADIO_DIGITS.indexOf(word);
      if (index >= 0) return String(index);
      return spokenNumbers[word] ?? word;
    })
    .join('');
  const digits = wholeNumbers[match[1]] ?? number.padStart(2, '0');
  return digits + (match[2]?.[0].toUpperCase() ?? '');
}
