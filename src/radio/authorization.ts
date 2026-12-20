import type { Aircraft, CommandIntent } from '../simulation/types.ts';
import { missions } from '../scenarios/missions.ts';
import { resolveScenario } from '../scenarios/scenario.ts';
import {
  controllerCuePayload,
  controllerMessage,
} from './phraseology/controller-radio.ts';
import { pilotCuePayload } from './phraseology/pilot-cue.ts';
import { pilotDelivery, pilotMessage } from './phraseology/pilot-radio.ts';

export function radioMission(
  id: string,
  scenario?: string,
  registry = missions,
) {
  if (scenario !== undefined) {
    const mission = resolveScenario(registry, scenario);
    return mission?.assignments.has(id) ? mission : null;
  }
  return (
    [...registry.values()].find(
      (m) => m.allowUnscopedRadio && m.assignments.has(id),
    ) ?? null
  );
}
export function pilotCue(payload: unknown, registry = missions) {
  const cue = pilotCuePayload(payload);
  if (!cue) return null;
  const mission = radioMission(cue.id, cue.scenario, registry);
  if (!mission) return null;
  const event = pilotMessage(
    cue.id,
    cue.radio,
    cue.cause,
    cue.rwy,
    mission,
    cue.holdRunway,
  );
  if (!event) return null;
  const callsign = mission.fleet[event.id]?.callsign ?? event.id;
  return pilotDelivery(event, callsign, voiceIndexes.get(callsign) ?? 0);
}

const recordedCallsigns = new Set(
  [...missions.values()].flatMap((mission) =>
    mission.recordedSchedule
      ? mission.recordedSchedule.flights.map(
          (flight) => flight.callsign ?? flight.id,
        )
      : [...mission.assignments.keys()],
  ),
);
const voiceIndexes = new Map(
  [...recordedCallsigns].map((callsign, index) => [callsign, index]),
);

export function controllerCue(payload: unknown, registry = missions) {
  const cue = controllerCuePayload(payload);
  if (!cue) return null;
  const mission = radioMission(cue.id, cue.scenario, registry);
  return mission ? controllerMessage(cue, mission) : null;
}

export function controllerIntentTransmission(
  p: Aircraft,
  intent: CommandIntent,
  scenario: string,
) {
  if ('action' in intent)
    return controllerTransmission(
      p,
      intent.action,
      intent.destination,
      scenario,
    );
  const cue = {
    station: 'tower',
    scenario,
    id: p.id,
    rwy: p.rwy,
    actions: intent.actions,
  };
  const line = controllerCue(cue);
  return line ? { cue, text: line.text } : null;
}
export function controllerTransmission(
  p: Aircraft,
  action: string,
  lead?: string,
  scenario?: string,
) {
  const mission = radioMission(p.id, scenario);
  if (!mission || lead !== undefined) return null;
  const cue = {
    station: 'tower' as const,
    ...(scenario ? { scenario } : {}),
    id: p.id,
    action,
    rwy: ['cross', 'hold'].includes(action)
      ? (p.holdShortRunway ?? p.nextCrossingRunway ?? p.rwy)
      : p.rwy,
  };
  const line = controllerMessage(cue, mission);
  return line ? { cue, text: line.text } : null;
}
