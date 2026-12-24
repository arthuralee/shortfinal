import { radioCallPattern } from './radio-performance.ts';

const courtesy = [
  'good +(?:morning|afternoon|evening|day|night|bye)',
  'goodbye',
  'thank +you',
  'thanks',
  'have +a +(?:good|great|nice) +(?:day|evening|night|one)',
  'see +(?:you|ya)',
  'take +care',
].join('|');

const courtesyPhrase = new RegExp('\\b(?:' + courtesy + ')\\b', 'i');
const punctuation = '[,.;:!]';
const separator = '[\\s,.;:!]';
const openingCourtesy = new RegExp(
  '^(?:(?:' + courtesy + ')\\s*' + punctuation + separator + '*)+',
  'i',
);
const closingCourtesy = new RegExp(
  separator + '+(?:' + courtesy + ')' + separator + '*$',
  'i',
);
const closingClause = new RegExp(
  '\\s*' + punctuation + separator + '*(?:' + courtesy + ')' + separator + '*$',
  'i',
);
const onlySeparators = new RegExp('^' + separator + '*$');
const clauseSeparator = new RegExp('^\\s*' + punctuation + separator + '*');
const beforeCallsign = new RegExp(punctuation + separator + '*$');

const words = (value: string) =>
  value.replace(/[^a-z0-9]/gi, ' ').replace(/ +/g, ' ');

// "U... United" can transcribe as "You United". Require the repeated
// initial and a single complete match, including any multiword carrier.
export function stripCallsignRestart(
  text: string,
  callsigns: readonly string[],
) {
  const prefix = /^(you|u)[ ,.;:]+(?=u[a-z])/i.exec(text);
  if (!prefix) return text;
  const original = words(text);
  const hits = callsigns.flatMap((call) => [
    ...original.matchAll(radioCallPattern(call)),
  ]);
  return hits.length === 1 && hits[0].index === prefix[1].length + 1
    ? text.slice(prefix[0].length)
    : text;
}

// In this position the phrase could supply a taxiway name, such as THANKS.
const incompleteExit =
  /\b(?:exit|vacate|turn +off)(?:[ ,.;:!]+(?:the|runway|at|via|on|taxiway))*$/i;

function stripClosingCourtesy(text: string, pattern: RegExp) {
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const kept = text.slice(0, match.index);
    if (incompleteExit.test(kept)) break;
    text = kept;
  }
  return text;
}

export function normalizeRadioCourtesy(
  raw: string,
  callsigns: readonly string[] = [],
) {
  if (!courtesyPhrase.test(raw)) return raw;
  let text = stripClosingCourtesy(
    raw.trim().replace(openingCourtesy, ''),
    closingCourtesy,
  );
  const patterns = callsigns.map(radioCallPattern);

  // A comma or sentence break separates a courtesy inside the outer callsign.
  for (const pattern of patterns) {
    const hits = [...text.matchAll(pattern)];
    const last = hits.find((hit) =>
      onlySeparators.test(text.slice(hit.index + hit[0].length)),
    );
    if (last) {
      const before = text.slice(0, last.index);
      if (beforeCallsign.test(before)) {
        const kept = stripClosingCourtesy(before, closingClause);
        if (kept !== before) text = kept + ' ' + text.slice(last.index);
      }
    }
    const first = text.matchAll(pattern).next().value;
    if (first?.index === 0) {
      const after = text.slice(first[0].length);
      const rest = after.replace(clauseSeparator, '');
      if (rest !== after && openingCourtesy.test(rest))
        text = first[0] + ' ' + rest.replace(openingCourtesy, '');
    }
  }

  if (text === raw || !patterns.length) return text;
  // A multiword carrier can itself contain a courtesy. Match against the same
  // words the address parser sees before allowing any removal.
  const before = words(raw),
    after = words(text);
  return patterns.some(
    (pattern) =>
      [...before.matchAll(pattern)].length !==
      [...after.matchAll(pattern)].length,
  )
    ? raw
    : text;
}
