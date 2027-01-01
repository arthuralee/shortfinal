import type { ParsedClearance, Shift } from '../../simulation/types.ts';
import { containsRadioNumber, radioCallPattern } from './radio-performance.ts';

// Never discard another instruction, a restriction, or a question. A number
// can belong to a flight that isn't on this frequency or in the roster.
const operational =
  /\b(?:runway|rwy|clear|cleared|clearance|land|landing|takeoff|take off|line|lineup|hold|stop|wait|cross|crossway|taxi|exit|vacate|push|pushback|contact|monitor|passing|switch|continue|resume|turn|follow|give way|yield|revise|go|approach|depart|departure|heading|climb|descend|maintain|behind|via|ground|traffic|wind|caution|expedite|immediate|keep|minimum delay|without delay)\b/i;
const qualification =
  /\b(?:not|no|never|negative|cancel|disregard|ignore|unable|unless|except|after|before|until|if|when|once|then|or|instead|only|expect|confirm|verify|repeat|say again|can|could|would|should|did|is|are|what|which|why|how|who)\b/i;

export function embeddedInstruction(
  text: string,
  planes: Shift['planes'],
  parse: (candidate: string) => ParsedClearance,
) {
  if (
    text.length > 600 ||
    /n[’']t\b/i.test(text) ||
    /[?？/／]|\b(?:correction|make that)\b/i.test(text)
  )
    return;
  // Keep offsets into the original transmission, including its punctuation
  // and frequencies. The ordinary parser must consume the entire suffix.
  const words = text.replace(/[^a-z0-9 ]/gi, ' ');
  const hits = Object.entries(planes).flatMap(([id, p]) => {
    if (
      p.phase === 'parked' ||
      p.phase === 'departed' ||
      p.controller === 'departure'
    )
      return [];
    return [...words.matchAll(radioCallPattern(p.callsign ?? id))].map((m) => ({
      id,
      start: m.index,
      end: m.index + m[0].length,
    }));
  });
  if (hits.length !== 1) return;
  const [{ id, start, end }] = hits;
  const before = words.slice(0, start).trim().replace(/ +/g, ' ');
  if (
    !before ||
    !words.slice(end).trim() ||
    containsRadioNumber(before) ||
    operational.test(before) ||
    qualification.test(before)
  )
    return;
  const result = parse(text.slice(start));
  if (
    !result.error &&
    result.id === id &&
    (result.action || result.actions?.length)
  )
    return result;
}
