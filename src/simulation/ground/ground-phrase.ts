import { operationalInstruction } from '../../radio/phraseology/instruction.ts';
import type { ParsedClearance } from '../types.ts';

export function groundPhrase(words: string) {
  const body = words
    .replace(/^good (?:morning|afternoon|evening) /, '')
    .replace(
      / (?:thanks|thank you|have a (?:good|great|nice) (?:day|flight|evening))$/,
      '',
    );
  return operationalInstruction(body)
    .replace(/^(?:now )?(?:you can )?(?:just )?(?=continue )/, '')
    .replace(
      /^(?:continue )?(?:that|the) traffic (?:has )?moved up (?:so )?(?:you can )?(?=continue via )/,
      '',
    );
}

// A replacement must stand on its own. Never discard a clearance limit,
// a different aircraft, or an unrecognized clause as a false start.
export function correctedTaxi(
  rest: string,
  parse: (words: string) => ParsedClearance,
): ParsedClearance | undefined {
  const parts = rest.split(
    / (?:actually|correction|make that|disregard that) /,
  );
  if (parts.length === 1) return;
  const invalid = {
    error: 'Say again the complete corrected taxi instruction.',
  };
  if (parts.length !== 2) return invalid;
  const previous = parse(parts[0]);
  if (
    previous.error ||
    previous.holdRunway ||
    !previous.destination ||
    !['taxi', 'reviseTaxi'].includes(previous.action ?? '')
  )
    return invalid;
  const next = parse(groundPhrase(parts[1]));
  if (next.error || next.id !== previous.id) return invalid;
  if (next.action === 'holdTaxi') return next;
  return next.action === previous.action && next.destination ? next : invalid;
}
