import { aircraftSnapshot } from '../movement/snapshot.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Shift,
} from '../types.ts';
import type { createGroundSpacing } from './spacing.ts';

type Intent = Extract<CommandIntent, { action: string }>;

export function applyConditionalTaxi(
  s: Shift,
  p: Aircraft,
  { trafficId, destination, runway }: Intent,
  currentRoute: string | undefined,
  applyRoute: (draft: Aircraft, intent: Intent) => CommandResult,
  spacing: ReturnType<typeof createGroundSpacing>,
): CommandResult {
  if (
    !p.manualGround ||
    p.controller !== 'ground' ||
    runway !== undefined ||
    !trafficId ||
    !destination ||
    p.taxiwayHold ||
    (p.groundRequest && p.groundRequest !== 'taxi')
  )
    return { error: 'Unable to accept conditional taxi from our position.' };

  // Check the intersection on the proposed route, not on the one being replaced.
  const draft = structuredClone(p);
  const action = p.groundRequest === 'taxi' ? 'taxi' : 'reviseTaxi';
  const change = action === 'taxi' || currentRoute !== destination;
  if (change) {
    const result = applyRoute(draft, { action, destination });
    if (result.error) return result;
  }
  const planes = Object.values(s.planes).map(aircraftSnapshot);
  const target = spacing.passingTraffic(draft, planes, trafficId);
  if (!target)
    return { error: 'Unable to give way to that traffic on this route.' };

  if (change) {
    const result = applyRoute(p, { action, destination });
    if (result.error) return result;
  }
  p.taxiHeld = true;
  delete p.keepTaxiSpeed;
  p.trafficSequence = {
    action: 'giveWay',
    target: target.id,
    waitForPass: { route: target.taxiRoute, phase: target.phase },
  };
  return { text: 'Holding for traffic before continuing taxi.' };
}
