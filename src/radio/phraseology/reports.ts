import type { PilotPhrase } from './pilot-radio.ts';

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
    (c, r, station) =>
      station +
      ', ' +
      c +
      ', holding short of runway ' +
      r +
      ', need another minute for checks.',
  ),
  checksComplete: report(
    'checks-complete',
    (c, r) => 'Tower, ' + c + ', now ready at runway ' + r + '.',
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
