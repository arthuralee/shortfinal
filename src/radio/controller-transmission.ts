import type { Aircraft, CommandOption, Shift } from '../simulation/types.ts';
import { pendingFor } from '../simulation/commands/amendments.ts';
import { linedTraffic } from './phraseology/intersection-traffic.ts';
import type { Mission } from '../scenarios/scenario.ts';
import { isGroundAction } from './phraseology/ground-radio.ts';
import { controllerMessage } from './phraseology/controller-radio.ts';
import { activeDepartureEntry } from './phraseology/departure-entry.ts';
export function controllerIntentTransmission(
  p: Aircraft,
  intent: CommandOption,
  mission: Mission,
  shift?: Shift,
) {
  if ('action' in intent) {
    if (!isGroundAction(intent.action))
      return controllerTransmission(p, intent.action, mission, shift);
    const cue = {
      station: 'ground' as const,
      scenario: mission.id,
      id: p.id,
      action: intent.action,
      ...(intent.holdRunway === undefined
        ? {}
        : { holdRunway: intent.holdRunway }),
      ...(intent.trafficId ? { trafficId: intent.trafficId } : {}),
      ...(intent.yieldAt ? { yieldAt: intent.yieldAt } : {}),
      rwy: intent.runway ?? p.rwy,
      ...(intent.destination === undefined
        ? {}
        : {
            destination:
              intent.action === 'reviseTaxi'
                ? (intent.via ?? intent.destination)
                : intent.destination,
          }),
    };
    const line = controllerMessage(cue, mission);
    return line ? { cue, text: line.text } : null;
  }
  const cue = {
    station: 'tower' as const,
    scenario: mission.id,
    id: p.id,
    rwy: p.rwy,
    actions: intent.actions,
  };
  const line = controllerMessage(cue, mission);
  return line ? { cue, text: line.text } : null;
}
export function controllerTransmission(
  p: Aircraft,
  action: string,
  mission: Mission,
  shift?: Shift,
) {
  const departureEntry = activeDepartureEntry(p, mission, action, p.rwy);
  const traffic =
    action === 'land' && shift
      ? linedTraffic(mission, p, shift.planes).find(
          (other) => !pendingFor(shift, other.id),
        )
      : undefined;
  const cue = {
    station: 'tower' as const,
    scenario: mission.id,
    id: p.id,
    action,
    ...(traffic ? { trafficId: traffic.id } : {}),
    ...(departureEntry ? { departureEntry } : {}),
    rwy: ['cross', 'hold'].includes(action)
      ? (p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy)
      : p.rwy,
  };
  const line = controllerMessage(cue, mission);
  return line ? { cue, text: line.text } : null;
}
