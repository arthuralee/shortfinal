interface PilotCue {
  id: string;
  radio: string;
  cause?: string;
  rwy?: string;
  holdRunway?: string;
  scenario: string;
}

export function pilotCuePayload(payload: unknown): PilotCue | null {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).some(
      (k) =>
        !['id', 'radio', 'cause', 'rwy', 'holdRunway', 'scenario'].includes(k),
    )
  )
    return null;
  const cue = payload as PilotCue;
  if (
    typeof cue.id !== 'string' ||
    typeof cue.scenario !== 'string' ||
    typeof cue.radio !== 'string' ||
    [cue.cause, cue.rwy, cue.holdRunway].some(
      (value) => value !== undefined && typeof value !== 'string',
    )
  )
    return null;
  return cue;
}
