import { runwayId, runwayLexeme } from '../../radio/phraseology/runways.ts';
import { movingTaxi } from '../movement/pace.ts';
import type { Aircraft, ParsedClearance } from '../types.ts';

const runway = new RegExp('^(?:runway |rwy )?' + runwayLexeme + '$');

export function groundPaceOrder(
  rest: string,
  p: Aircraft,
): ParsedClearance | undefined {
  const paceOrder = /^keep (?:your )?speed up$/.test(rest);
  const crossing = /^expedite crossing(?: (.+))?$/.exec(rest);
  if (paceOrder || crossing) {
    const spoken = crossing?.[1];
    const target = spoken?.match(runway);
    if (
      p.controller !== 'ground' ||
      (paceOrder &&
        !movingTaxi(p) &&
        p.phase !== 'crossing' &&
        p.phase !== 'exiting') ||
      (crossing &&
        (p.phase !== 'crossing' ||
          (spoken && (!target || runwayId(target) !== p.crossingRunway))))
    )
      return {
        id: p.id,
        error: 'Unable to comply with that Ground instruction now.',
      };
    return {
      id: p.id,
      action: paceOrder ? 'groundKeepSpeedUp' : 'groundExpediteCrossing',
      ...(target ? { runway: runwayId(target) } : {}),
    };
  }
}
