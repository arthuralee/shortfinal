interface PilotCue {
  trafficId?: string;
  yieldAt?: string;
  exitRefusal?: unknown;
  id: string;
  position?: unknown;
  repeated?: true;
  radio: string;
  cause?: string;
  phrasing?: import('./variations.ts').Phrasing;
  rwy?: string;
  destination?: string;
  departureEntry?: string;
  holdRunway?: string;
  actions?: import('../../simulation/types.ts').SurfaceAction[];
  crossingRunways?: string[];
  scenario: string;
}

function validConversationFields(cue: PilotCue) {
  return (
    (cue.repeated === undefined || cue.repeated === true) &&
    (cue.trafficId === undefined || cue.radio === 'groundTaxiAfter') &&
    (cue.yieldAt === undefined || cue.radio === 'groundTaxiAfter') &&
    (cue.exitRefusal === undefined || cue.radio === 'unableExit') &&
    (cue.position === undefined ||
      cue.radio === 'sayPosition' ||
      cue.radio === 'requestCrossing' ||
      cue.radio === 'crossingReminder' ||
      cue.radio === 'groundTaxiRequest')
  );
}

export function pilotCuePayload(payload: unknown): PilotCue | null {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).some(
      (k) =>
        ![
          'id',
          'exitRefusal',
          'phrasing',
          'radio',
          'position',
          'repeated',
          'cause',
          'rwy',
          'holdRunway',
          'crossingRunways',
          'actions',
          'destination',
          'trafficId',
          'yieldAt',
          'departureEntry',
          'scenario',
        ].includes(k),
    )
  )
    return null;
  const cue = payload as PilotCue;
  if (
    typeof cue.id !== 'string' ||
    typeof cue.scenario !== 'string' ||
    typeof cue.radio !== 'string' ||
    !validConversationFields(cue) ||
    (cue.crossingRunways !== undefined &&
      (!Array.isArray(cue.crossingRunways) ||
        !Array.from(cue.crossingRunways).every(
          (runway) => typeof runway === 'string',
        ))) ||
    (cue.phrasing !== undefined &&
      !['brief', 'alternate', 'friendly', 'namedVisual', 'final'].includes(
        cue.phrasing,
      )) ||
    [
      cue.cause,
      cue.rwy,
      cue.holdRunway,
      cue.destination,
      cue.trafficId,
      cue.yieldAt,
      cue.departureEntry,
    ].some((value) => value !== undefined && typeof value !== 'string')
  )
    return null;
  if (cue.radio === 'surface') {
    if (
      !Array.isArray(cue.actions) ||
      [
        cue.cause,
        cue.holdRunway,
        cue.crossingRunways,
        cue.phrasing,
        cue.destination,
        cue.departureEntry,
      ].some((value) => value !== undefined)
    )
      return null;
  } else if (cue.actions !== undefined) return null;
  return cue;
}
