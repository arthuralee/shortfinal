import { RADIO_DIGITS } from '../radio/radio-performance.ts';

const suffix = { L: 'left', R: 'right', C: 'center' };
export function spokenRunway(rwy: string) {
  return [RADIO_DIGITS[rwy[0]], RADIO_DIGITS[rwy[1]], suffix[rwy[2]]]
    .filter(Boolean)
    .join(' ');
}

const digit = '(?:[0-9]|' + [...RADIO_DIGITS, 'oh', 'niner'].join('|') + ')';
export const runwayLexeme =
  '(' +
  digit +
  ' ' +
  digit +
  '|(?:twenty|thirty) ' +
  digit +
  '|[0-9]{1,2}|ten|twenty|thirty) *(left|right|center|l|r|c)?\\b';
export function runwayId(match: RegExpMatchArray) {
  const number = match[1]
    .split(' ')
    .map((word) => {
      const index = RADIO_DIGITS.indexOf(word);
      if (index >= 0) return String(index);
      return (
        { oh: '0', niner: '9', twenty: '2', thirty: '3', ten: '10' }[word] ??
        word
      );
    })
    .join('');
  const digits =
    { twenty: '20', thirty: '30' }[match[1]] ?? number.padStart(2, '0');
  return digits + (match[2]?.[0].toUpperCase() ?? '');
}
