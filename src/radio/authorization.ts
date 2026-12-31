import { describeExitRefusal } from './phraseology/exit-refusal.ts';
import {
  conversationCue,
  conversationMessage,
} from './phraseology/pilot-conversation.ts';
import { surfacePilotMessage } from './phraseology/surface-radio.ts';
import {
  groundPilotMessage,
  groundReadbackContext,
} from './phraseology/ground-radio.ts';
import missions from '#content/radio';
import {
  controllerCuePayload,
  controllerMessage,
} from './phraseology/controller-radio.ts';
import { pilotCuePayload } from './phraseology/pilot-cue.ts';
import { pilotDelivery } from './phraseology/pilot-delivery.ts';
import { pilotMessage } from './phraseology/pilot-radio.ts';

export function radioMission(
  id: string,
  scenario: string,
  registry = missions,
) {
  if (!scenario) return null;
  const mission = registry.get(scenario);
  return mission?.assignments.has(id) ? mission : null;
}
export function pilotCue(payload: unknown, registry = missions) {
  const cue = pilotCuePayload(payload);
  if (!cue) return null;
  const mission = radioMission(cue.id, cue.scenario, registry);
  if (!mission) return null;
  const {
    radio,
    cause,
    holdRunway,
    crossingRunways,
    phrasing,
    destination,
    departureEntry,
  } = cue;
  const ground = radio.startsWith('ground') && radio !== 'ground';
  if (
    ground
      ? [cause, holdRunway, crossingRunways, phrasing, departureEntry].some(
          (v) => v !== undefined,
        )
      : destination !== undefined
  )
    return null;
  const conversational = conversationCue(radio);
  if (
    conversational &&
    [cause, holdRunway, crossingRunways, phrasing, departureEntry].some(
      (v) => v !== undefined,
    )
  )
    return null;
  const base = conversational
    ? conversationMessage(mission, cue.id, radio, cue.rwy, cue.position)
    : radio === 'surface'
      ? surfacePilotMessage(mission, cue.id, cue.rwy, cue.actions)
      : ground
        ? groundPilotMessage(cue, mission)
        : pilotMessage(
            cue.id,
            cue.radio,
            cue.cause,
            cue.rwy,
            mission,
            cue.holdRunway,
            cue.phrasing,
            cue.crossingRunways,
            departureEntry,
            cue.position,
          );
  const event =
    cue.exitRefusal === undefined
      ? base
      : describeExitRefusal(mission, base, cue.exitRefusal);
  if (!event) return null;
  const callsign = mission.fleet[event.id]?.callsign ?? event.id;
  const delivery = pilotDelivery(
    event,
    callsign,
    mission.fleet[event.id]?.voiceIndex ?? 0,
  );
  if (ground)
    Object.assign(
      delivery.readbackContext,
      groundReadbackContext(radio, event.destination, mission, cue.trafficId),
    );
  return delivery;
}

export function controllerCue(payload: unknown, registry = missions) {
  const cue = controllerCuePayload(payload);
  if (!cue) return null;
  const mission = radioMission(cue.id, cue.scenario, registry);
  return mission ? controllerMessage(cue, mission) : null;
}
