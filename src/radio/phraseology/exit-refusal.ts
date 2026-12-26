import type { RadioMission } from '../../scenarios/radio.ts';
import type { PilotMessage } from './pilot-radio.ts';
import { sayCall, spokenTaxiway } from './radio-performance.ts';

export function describeExitRefusal(
  mission: RadioMission,
  message: PilotMessage | null,
  refusal: unknown,
): PilotMessage | null {
  if (
    !message?.rwy ||
    message.radio !== 'unableExit' ||
    !refusal ||
    typeof refusal !== 'object' ||
    !('exit' in refusal) ||
    Object.keys(refusal).some((key) => key !== 'exit' && key !== 'alternative')
  )
    return null;
  const { id, rwy } = message;
  const { exit } = refusal;
  const proposed = 'alternative' in refusal ? refusal.alternative : undefined;
  const exits = mission.airport.directions[rwy].routes?.exits;
  const known = (name: unknown): name is string =>
    typeof name === 'string' &&
    /^[A-Z]+\d*$/.test(name) &&
    !!exits &&
    Object.hasOwn(exits, name);
  const alternative = known(proposed) ? proposed : undefined;
  if (!known(exit) || alternative === exit || proposed !== alternative)
    return null;
  const offer = alternative
    ? ', we can make ' + spokenTaxiway(alternative)
    : '';
  const callsign = sayCall(mission.fleet[id].callsign ?? id);
  return {
    ...message,
    exitRefusal: { exit, ...(alternative ? { alternative } : {}) },
    text: 'Unable ' + spokenTaxiway(exit) + offer + ', ' + callsign + '.',
  };
}
