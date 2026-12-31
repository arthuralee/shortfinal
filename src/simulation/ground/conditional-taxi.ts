import { aircraftSnapshot } from '../movement/snapshot.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Shift,
} from '../types.ts';
import type { createGroundSpacing } from './spacing.ts';

type Intent = Extract<CommandIntent, { action: string }>;

function canSequence(p: Aircraft, yieldAt?: string) {
  return (
    p.manualGround &&
    p.controller === 'ground' &&
    !p.taxiwayHold &&
    (yieldAt === undefined || !p.taxiHeld) &&
    (!p.groundRequest || p.groundRequest === 'taxi')
  );
}

export function applyConditionalTaxi(
  s: Shift,
  p: Aircraft,
  { trafficId, destination, runway, yieldAt, holdRunway }: Intent,
  currentRoute: string | undefined,
  applyRoute: (draft: Aircraft, intent: Intent) => CommandResult,
  spacing: ReturnType<typeof createGroundSpacing>,
  hold: (draft: Aircraft, taxiway: string) => CommandResult,
): CommandResult {
  if (
    !canSequence(p, yieldAt) ||
    runway !== undefined ||
    holdRunway !== undefined ||
    !trafficId ||
    !destination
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
  if (yieldAt !== undefined) {
    const result = hold(draft, yieldAt);
    if (result.error) return result;
  }
  const junction = spacing.heldJunction(draft);
  if (yieldAt !== undefined && !junction)
    return { error: 'Unable to locate that junction.' };
  const planes = Object.values(s.planes).map(aircraftSnapshot);
  const target = spacing.passingTraffic(draft, planes, trafficId, junction);
  if (!target)
    return { error: 'Unable to give way to that traffic on this route.' };

  if (change) {
    const result = applyRoute(p, { action, destination });
    if (result.error) return result;
  }
  if (junction) {
    p.taxiwayHold = draft.taxiwayHold;
    delete p.taxiHeld;
  } else p.taxiHeld = true;
  delete p.keepTaxiSpeed;
  p.trafficSequence = {
    action: 'giveWay',
    target: target.id,
    waitForPass: {
      route: target.taxiRoute,
      phase: target.phase,
      ...(junction ? { junction } : {}),
    },
  };
  return {
    text: junction
      ? 'Giving way at taxiway ' + yieldAt + '.'
      : 'Holding for traffic before continuing taxi.',
  };
}
