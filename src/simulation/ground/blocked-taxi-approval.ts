import { groundRoutePattern } from '../../radio/phraseology/ground-radio.ts';
import type { Aircraft, CommandOption, ParsedClearance } from '../types.ts';

export function approveBlockedTaxi(
  instruction: string,
  p: Aircraft,
  options: CommandOption[],
): ParsedClearance | undefined {
  const approval =
    /^(?:via (.+) approved|approved|(?:proceed|taxi|continue) as requested)$/.exec(
      instruction,
    );
  if (!approval) return;
  const destination = p.blockedTaxi?.alternative;
  const via = p.blockedTaxi?.via;
  if (
    !destination ||
    !via ||
    (approval[1] &&
      !new RegExp('^' + groundRoutePattern(via) + '$').test(approval[1])) ||
    !options.some(
      (o) =>
        'action' in o &&
        o.action === 'reviseTaxi' &&
        o.destination === destination,
    )
  )
    return { id: p.id, error: 'Say again the full Ground instruction.' };
  return { id: p.id, action: 'reviseTaxi', destination };
}
