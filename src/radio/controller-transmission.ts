import type { Aircraft, CommandIntent } from '../simulation/types.ts';
import type { Mission } from '../scenarios/scenario.ts';
import { isGroundAction } from './phraseology/ground-radio.ts';
import { controllerMessage } from './phraseology/controller-radio.ts';
import { activeDepartureEntry } from './phraseology/departure-entry.ts';
export function controllerIntentTransmission(
  p: Aircraft,
  intent: CommandIntent,
  mission: Mission,
) {
  if ('action' in intent) {
    if (!isGroundAction(intent.action))
      return controllerTransmission(p, intent.action, mission);
    const cue = {
      station: 'ground' as const,
      scenario: mission.id,
      id: p.id,
      action: intent.action,
      rwy: intent.runway ?? p.rwy,
      ...(intent.destination === undefined
        ? {}
        : { destination: intent.destination }),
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
) {
  const departureEntry = activeDepartureEntry(p, mission, action, p.rwy);
  const cue = {
    station: 'tower' as const,
    scenario: mission.id,
    id: p.id,
    action,
    ...(departureEntry ? { departureEntry } : {}),
    rwy: ['cross', 'hold'].includes(action)
      ? (p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy)
      : p.rwy,
  };
  const line = controllerMessage(cue, mission);
  return line ? { cue, text: line.text } : null;
}
