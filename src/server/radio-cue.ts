import { missions } from '../scenarios/missions.ts';
import { resolveScenario } from '../scenarios/scenario.ts';
import { controllerCue, pilotCue } from '../radio/authorization.ts';
import type { DialogueContext } from './providers/openai/dialogue.ts';

const pilots = ['marin', 'cedar', 'coral', 'verse', 'echo'];

export function authorizeCue(payload: unknown, registry = missions) {
  if (
    payload &&
    typeof payload === 'object' &&
    'station' in payload &&
    payload.station === 'tower'
  ) {
    const line = controllerCue(payload, registry);
    return line ? { ...line, voice: 'alloy' } : null;
  }
  const cue = pilotCue(payload, registry);
  return cue ? { ...cue, voice: pilots[cue.voiceIndex % pilots.length] } : null;
}

interface DialogueRequest {
  voice: string;
  callsign: string;
  textOnly?: boolean;
  context: DialogueContext;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validClearance(value: unknown): value is string | null {
  return (
    value === null ||
    value === 'land' ||
    value === 'lineup' ||
    value === 'takeoff'
  );
}
function within(value: unknown, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= max
  );
}
function validDestination(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === 'string' && /^[A-Z0-9]{2,4}$/.test(value))
  );
}
function validDistance(value: unknown): value is number | null {
  return value === null || within(value, 1000);
}

export function dialogueRequest(cue: unknown): DialogueRequest | null {
  if (!record(cue)) return null;
  const { id, scenario, dialogue } = cue;
  if (
    typeof id !== 'string' ||
    typeof scenario !== 'string' ||
    !record(dialogue)
  )
    return null;
  const { transmission, situation, textOnly } = dialogue;
  if (
    typeof transmission !== 'string' ||
    !transmission.trim() ||
    transmission.length > 600 ||
    (textOnly !== undefined && typeof textOnly !== 'boolean') ||
    !record(situation)
  )
    return null;
  const {
    phase,
    clearance,
    altitudeAgl,
    speedKnots,
    onRunway,
    holdingShort,
    nextExit,
    exitTaxiway,
    destination,
    distanceFinalNm,
  } = situation;
  const runway = (v: unknown): v is string | null =>
    v === null || (typeof v === 'string' && /^\d{2}[LRC]?$/.test(v));
  const taxiway = (v: unknown): v is string | null =>
    v === null || (typeof v === 'string' && /^[A-Z][0-9]?$/.test(v));
  if (
    typeof phase !== 'string' ||
    !/^[a-zA-Z]{1,20}$/.test(phase) ||
    !validClearance(clearance) ||
    !within(altitudeAgl, 60000) ||
    !Number.isInteger(altitudeAgl) ||
    !within(speedKnots, 800) ||
    !Number.isInteger(speedKnots) ||
    !runway(onRunway) ||
    !runway(holdingShort) ||
    !taxiway(nextExit) ||
    !taxiway(exitTaxiway) ||
    !validDestination(destination) ||
    !validDistance(distanceFinalNm)
  )
    return null;
  const mission = resolveScenario(missions, scenario);
  const assignedRunway = mission?.assignments.get(id);
  if (!mission || !assignedRunway) return null;
  const voice = authorizeCue({
    scenario,
    id,
    radio: 'again',
    rwy: assignedRunway,
  })?.voice;
  if (!voice) return null;
  return {
    voice,
    callsign: mission.fleet[id].callsign ?? id,
    textOnly: textOnly === true,
    context: {
      transmission,
      assignedRunway,
      phase,
      clearance,
      altitudeAgl,
      speedKnots,
      onRunway,
      holdingShort,
      nextExit,
      exitTaxiway,
      destination,
      distanceFinalNm,
    },
  };
}
