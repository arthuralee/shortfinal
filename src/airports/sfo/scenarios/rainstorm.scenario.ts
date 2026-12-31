import { sfo } from '../airport.ts';
import { performanceFor } from '../../../aircraft/performance.ts';
import {
  defineScenario,
  type ScenarioFlight,
} from '../../../scenarios/scenario.ts';
import { WINDOW_PADDING } from '../../../scenarios/window.ts';
import { recordedAppearance } from './recorded-appearance.ts';
import { departureLeadTime } from './departure-lead.ts';
import { movements } from './rainstorm-traffic.ts';

const period = { start: 14 * 60 + 15, minutes: 30 };
const start = period.start * 60;
const checkIn = 6.5 * 1852;
const approach = 64;
const traffic = movements
  .map<ScenarioFlight>(
    ([
      operation,
      time,
      rwy,
      direction,
      operator,
      type,
      remote,
      number,
      concourse,
    ]) => {
      const second = Date.parse('1970-01-01T' + time + 'Z') / 1000;
      const stand = 'concourse-' + concourse;
      const arrival = direction === 'A';
      const perf = performanceFor(type, approach);
      const lead = arrival
        ? checkIn / perf.approach
        : departureLeadTime(stand, rwy, perf.taxi);
      return {
        id: 'SFO-' + operation,
        operation,
        operator,
        callsign: operator + ' ' + number,
        flight: operator + number,
        type,
        appearance: recordedAppearance(operation, operator, type),
        arrival,
        rwy,
        second,
        scheduledOrder: second,
        scheduledLocal: time.slice(0, 5),
        due: Math.max(0, second - start - lead),
        ...(arrival
          ? { arrivalStand: stand, arrivalGate: { match: 'unmatched' } }
          : { departureStand: stand, departureGate: { match: 'unmatched' } }),
        from: arrival ? remote : sfo.code,
        to: arrival ? sfo.code : remote,
        color: '#76a5f7',
      };
    },
  )
  .sort((a, b) => a.due - b.due);

export default defineScenario({
  id: 'rainstorm',
  airport: sfo,
  title: 'Rainstorm',
  brief: '14:15–14:45 PST · 26 recorded movements',
  objective:
    'Land on the 19s and depart on the 10s in light rain. Expect 2½ SM and gusts to 21 kt at 14:31.',
  intro: 'SFO tower. Arrivals on the 19s, departures on the 10s.',
  guide:
    'Watch for gaps between arrivals before releasing departures. Both 19s exit at Mike. Arrivals on 19L need clearance across 19R. Visibility drops at 14:31 as southeast winds gust to 21 knots.',
  summary: 'Rainstorm · December 27, 2023 · 14:15–14:45 PST',
  scheduleNote:
    'Recorded SFO movements and weather from December 27, 2023. Callsigns, stands, taxi timing and individual gusts are simulated.',
  date: '2023-12-27',
  boardDate: 'DEC 27 · PST',
  active: ['19L', '19R', '10L', '10R'],
  scheduleWindow: period,
  start,
  duration: period.minutes * 60 + WINDOW_PADDING,
  parkingGrace: WINDOW_PADDING,
  rollingBoard: true,
  checkIn,
  approach,
  bounds: { xMin: -3400, xMax: 7200, zMin: -12000, zMax: 4200 },
  weatherReports: [
    {
      at: 13 * 3600 + 56 * 60,
      windDirection: 160,
      windSpeed: 11,
      visibilitySM: 6,
      ceiling: 1700,
      cloud: 1,
      rain: 0.52,
    },
    {
      at: 14 * 3600 + 31 * 60,
      windDirection: 140,
      windSpeed: 13,
      gust: 21,
      visibilitySM: 2.5,
      ceiling: 1800,
      cloud: 1,
      rain: 0.64,
    },
  ],
  traffic,
});
