import type { Aircraft } from '../../simulation/types.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import type { PilotMessage, PilotPhrase } from './pilot-radio.ts';
import { spokenTaxiway } from './radio-performance.ts';
import { taxiPosition } from './taxi-request.ts';

export function crossingPosition(p: Aircraft, radio: string) {
  // After the first crossing the connector may no longer be the exit taxiway.
  if (
    (radio === 'requestCrossing' || radio === 'crossingReminder') &&
    p.arrival &&
    p.phase === 'holdingCross' &&
    !p.arrivalCrossingIndex &&
    p.exitName
  )
    return { taxiway: p.exitName };
}

export function identifiedCrossing(
  mission: RadioMission,
  message: PilotMessage | null,
  position: unknown,
): PilotMessage | null {
  if (
    !message ||
    !['requestCrossing', 'crossingReminder'].includes(message.radio)
  )
    return null;
  const assigned = mission.assignments.get(message.id);
  if (!assigned || !message.rwy) return null;
  const location = taxiPosition(mission, message.id, assigned, position);
  if (!location) return null;
  const route =
    mission.airport.directions[assigned]?.routes?.exits?.[location.taxiway];
  if (route?.crossings?.[0]?.runway !== message.rwy) return null;
  return {
    ...message,
    position: location,
    text:
      message.text.slice(0, -1) +
      ' on ' +
      spokenTaxiway(location.taxiway) +
      '.',
  };
}

export const acknowledgements: Record<string, Omit<PilotPhrase, 'source'>> = {
  cancelTakeoff: {
    category: 'normal',
    template: (c, r) =>
      'Takeoff clearance canceled, runway ' + r + ', ' + c + '.',
  },
  disregard: {
    category: 'normal',
    template: (c) => 'Disregarding last transmission, ' + c + '.',
  },
};

// Game-authored position reports, separate from verbatim transcript sources.
// A cause is mandatory so these cannot double as a clearance readback.
type Report = Pick<PilotPhrase, 'template' | 'causes' | 'category'>;
function report(cause: string, template: Report['template']): Report {
  return { template, category: 'unusual', causes: [cause] };
}
export const reports = {
  needTime: report(
    'finishing-checks',
    (c) => "Unable, we'll call you ready, " + c + '.',
  ),
  checksComplete: report(
    'checks-complete',
    (c, r) => 'Tower, ' + c + ', ready for departure, runway ' + r + '.',
  ),
  readyAgain: report(
    'unanswered',
    (c, r) => 'Tower, ' + c + ', ready at runway ' + r + '.',
  ),
  stillLined: report(
    'extended-lineup',
    (c, r) => 'Tower, ' + c + ', still in position on runway ' + r + '.',
  ),
  requestDeparture: report(
    'awaiting-departure',
    (c) => 'Tower, ' + c + ', over to departure?',
  ),
  requestCrossing: report(
    'ground-return',
    (c, r) =>
      'Tower, ' +
      c +
      ', back with you, holding short of runway ' +
      r +
      ', request crossing.',
  ),
  crossingReminder: report(
    'awaiting-crossing',
    (c, r) =>
      'Tower, ' + c + ', holding short of runway ' + r + ', request crossing.',
  ),
  departureCrossingCheckIn: report(
    'departure-crossing',
    (c, r, station) =>
      station +
      ', ' +
      c +
      ', holding short of runway ' +
      r +
      ', request crossing.',
  ),
  requestGround: report(
    'awaiting-ground',
    (c, r) => 'Tower, ' + c + ', clear of runway ' + r + ', over to ground?',
  ),
  runwayTraffic: report(
    'traffic-on-runway',
    (c, r) => 'Tower, ' + c + ', traffic on runway ' + r + '.',
  ),
  unablePlan: report('plan-blocked', (c) => 'Unable, ' + c + '.'),
  missedExit: report(
    'missed-exit',
    (c) => 'Unable that exit, continuing rollout, ' + c + '.',
  ),
} satisfies Record<string, Report>;
