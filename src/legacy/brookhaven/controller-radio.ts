import { controllerDelivery } from '../../radio/phraseology/controller-radio.ts';
import { sayCall } from '../../radio/phraseology/radio-performance.ts';
import { ARR, AIRLINE_ARRIVAL } from './layout.ts';
import { legacyRadio } from './pilot-radio.ts';

// Speak the existing, fixed game clearance text; never synthesize caller-supplied text.
export const instruction: Record<string, string> = {
  land: 'wind two six zero at eight, runway two seven, cleared to land',
  continue: 'continue approach, runway two seven',
  takeoff: 'wind two six zero at eight, runway two seven, cleared for takeoff',
  lineup: 'runway two seven, line up and wait',
  around: 'go around',
  cross: 'cross runway two seven at Charlie',
  hold: 'hold short of runway two seven',
  holdpos: 'hold position',
  resume: 'resume taxi',
  exitBravo: 'exit at Bravo',
  exitDelta: 'exit at Delta',
  taxi: 'taxi',
  push: 'pushback approved',
  handoff: 'contact departure one two four point seven',
  handoffGround: 'contact ground one two one point seven',
  northTaxi:
    'taxi to North Parking via Alpha, cross runway two seven at Charlie',
};
export function controllerCue(payload: unknown) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).some(
      (key) => !['station', 'id', 'action', 'lead', 'taxiTo'].includes(key),
    )
  )
    return null;
  const { station, id, action, lead, taxiTo } = payload as Record<
    string,
    unknown
  >;
  if (
    station !== 'tower' ||
    typeof id !== 'string' ||
    !legacyRadio(id) ||
    typeof action !== 'string' ||
    (lead !== undefined && typeof lead !== 'string') ||
    (taxiTo !== undefined && typeof taxiTo !== 'string')
  )
    return null;
  let line;
  if (action !== 'taxi' && taxiTo !== undefined) return null;
  if (action === 'follow' || action === 'followLand') {
    if (
      ![ARR, AIRLINE_ARRIVAL].includes(id) ||
      typeof lead !== 'string' ||
      ![ARR, AIRLINE_ARRIVAL].includes(lead) ||
      lead === id
    )
      return null;
    line =
      'follow ' +
      sayCall(lead) +
      (action === 'followLand' ? ', runway two seven, cleared to land' : '');
  } else {
    if (lead !== undefined || !Object.hasOwn(instruction, action)) return null;
    line = instruction[action];
    if (action === 'taxi') {
      if (taxiTo === 'park') line = 'taxi to parking via Alpha';
      else if (taxiTo === 'hold')
        line =
          'taxi to runway two seven via Alpha, hold short of runway two seven';
      else return null;
    }
  }
  return controllerDelivery(
    id,
    id,
    line,
    typeof lead === 'string' ? lead : undefined,
  );
}
