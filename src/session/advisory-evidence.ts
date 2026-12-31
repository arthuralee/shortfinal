import { validAdvisories } from '../radio/advisories.ts';
import {
  containsRadioNumber,
  radioCarrierPattern,
  taxiwayId,
} from '../radio/phraseology/radio-performance.ts';
import { runwayLexeme } from '../radio/phraseology/runways.ts';
import { groundWords } from '../simulation/ground-radio.ts';

// The model supplies the boundaries. Only informational reports can be
// excluded from corroboration, never an arbitrary unmatched fragment.
const topic =
  /\b(?:caution|traffic|winds?|birds?|wildlife|flock|braking action|visibility|weather|rain|fog|snow|wake turbulence|wind ?shear|advisory|(?:[a-z]+ ){1,4}(?:reported|observed|spotted))\b/;
const conditional =
  /\b(?:if|after|before|behind|until|unless|when|once|while|then|except|instead|only|pending|subject|provided|or|but|without|necessary)\b/;
const uncertain =
  /\b(?:not|no|never|negative|unable|don t|cannot|can t|won t|mustn t|may|might|possibly|maybe|perhaps|uncertain|unsure|confirm|verify|say again|repeat|can|could|would|should|must|you|your|please)\b/;
const revision =
  /\b(?:correction|make that|expect|ignore|disregard|abort|abandon|discontinue|stand ?by|cancel|amend|revise|change|instructions?)\b/;
const movement =
  /\b(?:clear|cleared|clearance|land|take ?off|line ?up|hold|wait|stop|cross|crossway|taxi|taxiing|proceed|continue|resume|turn|exit|vacate|push|pushback|release|follow|yield|go|depart|fly|climb|descend|avoid|divert|backtrack|use|take|join|pass|via|route|direct)\b/;
const directive =
  /\b(?:contact|monitor|switch|report|advise|maintain|remain|stay|keep|expedite|expedited|immediate|immediately|delay|speed|slow|reduce|increase|assigned|request|require|restrict|limit|await|pause|defer|allow|let|give|make)\b/;
const identifier =
  /\b(?:runway|rwy|taxiway|intersection|gate|stand|heading|frequency|point|decimal|tower|ground|center|squawk|left|right)\b/;

export function mayIncludeAdvisory(body: string) {
  return (
    topic.test(body) &&
    /\b(?:taxi|taxiing|via|proceed|take|use|follow|give|yield|cross|crossway|pushback|stop|hold|contact|monitor|switch|tower|turn|resume|expedite)\b/.test(
      body,
    )
  );
}

// Numbers need their own context. An unqualified number might be another
// flight, runway, taxiway, frequency or limit, even outside the live roster.
// "A Delta 737" describes traffic. "Delta 737" may address another
// flight, and "Delta" alone may be part of the taxi route.
const aircraft = new RegExp(
  '\\b(?:(?:boeing|airbus|(?:a|an)(?: (?:' +
    radioCarrierPattern +
    '))?) (?:[ab]?[37]\\d{2}|triple seven)|[ab][37]\\d{2})\\b',
  'g',
);

function windReport(words: string) {
  return (
    /^winds? .+ at .+$/.test(words) &&
    words
      .split(' ')
      .every(
        (word) =>
          /^(?:winds?|variable|at|gusts?|gusting|to|knots|[0-9]{1,3})$/.test(
            word,
          ) ||
          (/^[a-z]+$/.test(word) && containsRadioNumber(word)),
      )
  );
}

function informational(words: string) {
  if (words.search(topic) !== 0 || !words.includes(' ')) return false;
  const description = words
    .replace(aircraft, 'aircraft')
    .replace(/\bthe (?:parallel )?runway$/, 'the pavement');
  if (
    [conditional, uncertain, revision, movement, directive, identifier].some(
      (pattern) => pattern.test(description),
    )
  )
    return false;
  if (
    description
      .split(' ')
      .some(
        (word, index, all) =>
          (word !== 'a' || index === all.length - 1) &&
          taxiwayId(word).length === 1,
      )
  )
    return false;
  const rest = description.replace(/\b(?:[0-9]{1,2}|[a-z]+) miles?\b/g, '');
  return !containsRadioNumber(rest) || windReport(words);
}

const location = new RegExp('^(?:runway|rwy) *' + runwayLexeme + '$');

// Do not splice a runway number, taxi route or command together across a
// report. Tower can insert a report between a named runway and clearance.
function joinOperational(parts: string[]) {
  if (parts.length === 1) return parts[0];
  if (
    parts.length === 2 &&
    location.test(parts[0]) &&
    /^(?:clear(?:ed)?|line up|you are cleared)\b/.test(parts[1])
  )
    return parts.join(' ');
}

export function operationalBody(
  transcript: string,
  body: string,
  advisories: string[] = [],
) {
  if (!validAdvisories(advisories)) return;
  if (!advisories.length) return body;
  const source = ' ' + groundWords(body) + ' ';
  const parts: string[] = [];
  let start = 0;
  for (const quote of advisories) {
    if (!transcript.includes(quote)) return;
    const words = groundWords(quote);
    if (!informational(words)) return;
    const span = ' ' + words + ' ';
    const index = source.indexOf(span);
    if (index < start || index !== source.lastIndexOf(span)) return;
    const kept = source.slice(start, index).trim();
    if (kept) parts.push(kept);
    start = index + span.length - 1;
  }
  const last = source.slice(start).trim();
  if (last) parts.push(last);
  return joinOperational(parts);
}
