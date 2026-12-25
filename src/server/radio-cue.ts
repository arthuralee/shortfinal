import { radioCallPattern } from '../radio/phraseology/radio-performance.ts';
import { runwayId, runwayLexeme } from '../radio/phraseology/runways.ts';
import { crewDirection } from '../radio/phraseology/crew.ts';
import missions from '#content/radio';
import { controllerCue, pilotCue } from '../radio/authorization.ts';
import type { PilotSituation } from '../radio/types.ts';
import type { DialogueContext } from './providers/openai/dialogue.ts';

const pilots = ['marin', 'cedar', 'coral', 'verse', 'echo'];

export function authorizeCue(payload: unknown, registry = missions) {
  if (
    payload &&
    typeof payload === 'object' &&
    'station' in payload &&
    (payload.station === 'tower' || payload.station === 'ground')
  ) {
    const line = controllerCue(payload, registry);
    return line ? { ...line, voice: 'alloy' } : null;
  }
  return authorizePilot(payload, registry);
}

function authorizePilot(payload: unknown, registry = missions) {
  const cue = pilotCue(payload, registry);
  return cue
    ? {
        ...cue,
        crew: crewDirection(cue.id, cue.readbackContext.callsign),
        voice: pilots[cue.voiceIndex % pilots.length],
      }
    : null;
}

interface DialogueRequest {
  voice: string;
  crew: string;
  callsign: string;
  textOnly?: boolean;
  context: DialogueContext;
}

const statusRunway = new RegExp(
  '^(?:(?:on )?(?:runway|rwy) )?' + runwayLexeme + '$',
);

// A runway assignment alone must never yield an affirmative clearance report.
export function clearanceStatus({ callsign, context }: DialogueRequest) {
  const words = context.transmission
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
  const calls = [...words.matchAll(radioCallPattern(callsign))];
  const call = calls[0];
  if (
    !call ||
    calls.length !== 1 ||
    (call.index !== 0 && call.index + call[0].length !== words.length)
  )
    return;
  const question = words
    .replace(call[0], '')
    .trim()
    .match(
      /^(?:are you|confirm(?: you are)?) (?:still )?cleared (to land|for take ?off)\b(.*)$/,
    );
  if (!question) return;
  if (context.station === 'ground') return { kind: 'clarify' as const };
  const action = question[1] === 'to land' ? 'land' : 'takeoff';
  const rest = question[2].trim();
  const runway = rest.match(statusRunway);
  if (rest && !runway) return { kind: 'clarify' as const };
  const cleared =
    context.clearance === action &&
    (!runway || runwayId(runway) === context.assignedRunway);
  return { kind: 'question' as const, answer: cleared ? 'Affirm' : 'Negative' };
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
function validReading(value: unknown, max: number): value is number {
  return within(value, max) && Number.isInteger(value);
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

function dialogueSituation(situation: unknown): PilotSituation | null {
  if (!record(situation)) return null;
  const {
    station,
    readyForDeparture,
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
    (station !== undefined && station !== 'ground') ||
    (readyForDeparture !== undefined &&
      (phase !== 'holding' || typeof readyForDeparture !== 'boolean')) ||
    typeof phase !== 'string' ||
    !/^[a-zA-Z]{1,20}$/.test(phase) ||
    !validClearance(clearance) ||
    !validReading(altitudeAgl, 60000) ||
    !validReading(speedKnots, 800) ||
    !runway(onRunway) ||
    !runway(holdingShort) ||
    !taxiway(nextExit) ||
    !taxiway(exitTaxiway) ||
    !validDestination(destination) ||
    !validDistance(distanceFinalNm)
  )
    return null;
  return {
    ...(station === 'ground' ? { station } : {}),
    ...(typeof readyForDeparture === 'boolean' ? { readyForDeparture } : {}),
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
  };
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
  const { transmission, textOnly } = dialogue;
  if (
    typeof transmission !== 'string' ||
    !transmission.trim() ||
    transmission.length > 600 ||
    (textOnly !== undefined && typeof textOnly !== 'boolean')
  )
    return null;
  const situation = dialogueSituation(dialogue.situation);
  if (!situation) return null;
  const mission = missions.get(scenario);
  const assignedRunway = mission?.assignments.get(id);
  if (!mission || !assignedRunway) return null;
  const pilot = authorizePilot({
    scenario,
    id,
    radio: 'again',
    rwy: assignedRunway,
  });
  if (!pilot) return null;
  return {
    voice: pilot.voice,
    crew: pilot.crew,
    callsign: mission.fleet[id].callsign ?? id,
    textOnly: textOnly === true,
    context: { transmission, assignedRunway, ...situation },
  };
}
