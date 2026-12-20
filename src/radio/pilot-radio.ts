import { radioPerformance, sayCall } from './radio-performance.ts';
import { missions } from '../game/missions.ts';
import {
  isArrivalCrossing,
  isDepartureCrossing,
  resolveScenario,
  type Mission,
} from '../game/scenario.ts';
import { spokenRunway } from '../game/runways.ts';

const files = {
  398516: 'ATC 3-FAA SFO Accident Report-Rel.pdf',
  40382822: 'ATC 3 - Attachment 1 - ATC Transcripts-Redacted.PDF',
  40466706: 'FAA ATC Report-Redacted.PDF',
  40311942: 'ATC Transcript - Provided by Cessna-Master.PDF',
  40221514: 'BMI ATC Transcript Between Tower and Mesaba 3294-Master.PDF',
  40369362:
    'Transcription of Communications between N293PA and Local DVT Controller.-Master.PDF',
  40415077: 'ATC Transcripts and Interviews-Redacted.PDF',
  19706523: 'Report_WPR24FA083_CVR_Factual_ final_upload-Rel.pdf',
};
const docket = (id, page) =>
  'https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=.PDF&FileName=' +
  encodeURIComponent(files[id]) +
  '&ID=' +
  id +
  '#page=' +
  page;
const brookAir = ['UNITED 2083', 'JETBLUE 217', 'DELTA 639', 'AMERICAN 305'];
const identifiers = [...missions.values()].flatMap((m) =>
  m.recordedSchedule
    ? m.recordedSchedule.flights.map((f) => f.callsign ?? f.id)
    : [...m.assignments.keys()],
);
const localArrivals = [...missions.values()].flatMap((m) =>
  Object.entries(m.fleet)
    .filter(([, f]) => f.arrival)
    .map(([id, f]) => f.callsign ?? id),
);
const localDepartures = [...missions.values()].flatMap((m) =>
  Object.entries(m.fleet)
    .filter(([, f]) => !f.arrival)
    .map(([id, f]) => f.callsign ?? id),
);
const air = [...new Set([...brookAir, ...identifiers])];
const arrivals = [
  ...new Set(['JETBLUE 217', 'AMERICAN 305', ...localArrivals]),
];
export const pilotFleet = [
  ...new Set([...brookAir, 'AIRPORT 4', ...identifiers]),
];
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
export const legacyRadio = (id: string, scenario?: string) =>
  scenario === undefined && (brookAir.includes(id) || id === 'AIRPORT 4');
const fleet = pilotFleet;
const voiceIndexes = new Map(fleet.map((callsign, index) => [callsign, index]));
const observed = (url, locator, transcription = 'human') =>
  Object.freeze({ url, locator, transcription });
const line = (template, source, voices = fleet) =>
  Object.freeze({
    template,
    source,
    category: 'normal',
    voices: Object.freeze([...voices]),
  });
const unusual = (base, ...causes) =>
  Object.freeze({
    ...base,
    category: 'unusual',
    causes: Object.freeze(causes),
  });
const anc = docket(40382822, 5),
  den = docket(40466706, 16),
  full = docket(40311942, 2),
  bmi = docket(40221514, 2),
  dvt = docket(40369362, 1);
const kagc =
  'https://huggingface.co/datasets/twangodev/tartanaviation-atc-labels';
// Reviewed templates only. The closed slots are station, runway,
// crossing point and the active aircraft's identity. Do not compose phrases
// from free text or mirror unreviewed ATC utterances.
export const pilotPhrases = Object.freeze({
  visual: line(
    (c, runway) => 'Tower, ' + c + ', visual for ' + runway + '.',
    observed(
      den,
      'Denver tower PDF page 16, GLA6064 pilot check-in; omit greeting and position fix',
    ),
    arrivals,
  ),
  departureCheckIn: line(
    (c, runway, station) =>
      `${station}, ${c}, holding short of runway ${runway}.`,
    observed(
      'https://www.ntsb.gov/investigations/AccidentReports/Reports/AIR2402.pdf#page=15',
      'Austin AIR-24-02 section 1.1, 06:38:47 pilot reports short of runway on first contact with local control; use requested tower address and hold-short wording',
      'user-requested-wording',
    ),
    localDepartures,
  ),
  hold: line(
    (c, runway) => 'Holding short ' + runway + ', ' + c + '.',
    observed(
      docket(19706523, 27),
      'Grand Junction PDF page 27, over-the-air RDO-2 hold-short readback',
    ),
  ),
  lineup: line(
    (c, runway) => 'Line up and wait ' + runway + ', ' + c + '.',
    observed(
      docket(40415077, 6),
      'Boise local transcript PDF page 6, N321LC line-up-and-wait readback',
    ),
    air,
  ),
  takeoff: line(
    (c, runway) =>
      runway[0].toUpperCase() +
      runway.slice(1) +
      ' cleared for takeoff, ' +
      c +
      '.',
    observed(
      docket(19706523, 27),
      'Grand Junction PDF page 27, over-the-air RDO-2 takeoff readback',
    ),
    air,
  ),
  land: line(
    (c, runway) => 'Runway ' + runway + ', cleared to land, ' + c + '.',
    observed(
      bmi,
      'Bloomington PDF page 2, MES3294 landing readback; omit acknowledgment filler',
    ),
    arrivals,
  ),
  confirmLand: line(
    (c, runway) => 'Confirm cleared to land, runway ' + runway + ', ' + c + '.',
    observed(
      kagc,
      'kagc/04-29-22/106/4, ASR landing clarification candidate; Arthur selected this wording',
      'asr-user-reviewed-wording',
    ),
    arrivals,
  ),
  goAround: unusual(
    line(
      (c, runway) => c + ', going around.',
      observed(
        full,
        'Fullerton local transcript PDF page 2, N321AL pilot acknowledges go-around',
      ),
      arrivals,
    ),
    'ordered',
    'occupied-runway',
    'no-landing-clearance',
  ),
  requestCross: line(
    (c, runway) =>
      'Tower, ' + c + ', request clearance to cross ' + runway + ' at Charlie.',
    observed(anc, 'Anchorage PDF page 5, A10 vehicle crossing request'),
    ['AIRPORT 4'],
  ),
  cross: line(
    (c, runway) => 'Crossing ' + runway + ', ' + c + '.',
    observed(
      anc,
      'Anchorage PDF page 5, A10 crossing readback; reuse intact crossing clause',
    ),
    ['AIRPORT 4', ...localArrivals, ...localDepartures],
  ),
  crossGround: line(
    (c, runway) => 'Cross ' + runway + ' and over to ground, ' + c + '.',
    observed(
      docket(398516, 78),
      'San Francisco tower PDF page 78, 18:21:29 UTC United 697 crossing and ground readback; replace callsign, omit thanks',
    ),
    localArrivals,
  ),
  crossHold: line(
    (c, runway, _station, holdRunway) =>
      `Cross ${runway}, hold short ${holdRunway}, ${c}.`,
    observed(
      docket(19706523, 27),
      'Grand Junction PDF page 27, hold-short readback paired with the crossing clause',
      'user-requested-wording',
    ),
    localDepartures,
  ),
  crossClear: line(
    (c, runway) => 'Tower, ' + c + ', clear of ' + runway + '.',
    observed(anc, 'Anchorage PDF page 5, A10 reports runway clear'),
    ['AIRPORT 4'],
  ),
  sight: line(
    (c, runway) => 'Traffic in sight, ' + c + '.',
    observed(dvt, 'Deer Valley PDF page 1, TF293 traffic-in-sight reply'),
    arrivals,
  ),
  readyTaxi: line(
    (c, runway) => 'Ground, ' + c + ', ready for taxi.',
    observed(anc, 'Anchorage PDF page 5, CAL011 pilot ready for taxi'),
    air,
  ),
  ground: line(
    (c, runway) => 'Over to ground, ' + c + '.',
    observed(
      docket(398516, 77),
      'San Francisco tower PDF page 77, UAL697 handoff readback; reuse intact frequency-change clause only',
    ),
    arrivals,
  ),
  departure: line(
    (c, runway) => 'Switch to departure, ' + c + '.',
    observed(
      anc,
      'Anchorage PDF page 5, AER21 explicitly acknowledges tower handoff to departure; omit greeting',
    ),
    air,
  ),
  missedDeparture: unusual(
    line(
      (c, runway) => 'Switch to departure, ' + c + '.',
      observed(
        anc,
        'Anchorage PDF page 5, AER21 handoff readback reused for an instructed missed-approach frequency change',
      ),
      localArrivals,
    ),
    'missed-approach',
  ),
  unableExit: unusual(
    line(
      () => 'Unable.',
      observed(
        'https://www.ntsb.gov/investigations/AccidentReports/Reports/AAR1003.pdf#page=192',
        'US Airways 1549, appendix B, 15:28:35 RDO-1. Use only the intact refusal to an infeasible instruction, originally a return to the airport.',
      ),
      localArrivals,
    ),
    'exit-unreachable',
  ),
  again: line(
    (c, runway) => c + ', say again.',
    observed(
      kagc,
      'kagc/02-17-22/35/17, ASR pilot clarification candidate; keep only operative words',
      'asr',
    ),
    air,
  ),
});

export function pilotMessage(
  id: string,
  key?: string,
  cause?: string,
  rwy?: string,
  mission?: Mission,
  holdRunway?: string,
) {
  if (!Object.hasOwn(pilotPhrases, key)) return null;
  if (key === 'crossHold' ? !mission || !holdRunway : holdRunway !== undefined)
    return null;
  const entry = pilotPhrases[key];
  if (
    entry.category === 'unusual'
      ? !entry.causes.includes(cause)
      : cause !== undefined
  )
    return null;
  if (mission) {
    const assigned = mission.assignments.get(id);
    if (!assigned || !rwy) return null;
    const arrival = !!mission.fleet[id].arrival;
    if (arrival) {
      const crossing = ['cross', 'crossGround', 'crossHold', 'hold'].includes(
        key,
      );
      if (
        crossing
          ? !isArrivalCrossing(mission, assigned, rwy, holdRunway)
          : assigned !== rwy
      )
        return null;
    } else if (key === 'crossHold') {
      if (
        !mission.groundRoutes
          .get(id)
          ?.crossings.some(
            ({ runway }, index, crossings) =>
              runway === rwy &&
              (crossings[index + 1]?.runway ?? assigned) === holdRunway,
          )
      )
        return null;
    } else if (key === 'cross' || assigned !== rwy) {
      if (
        !['cross', 'hold', 'departureCheckIn'].includes(key) ||
        !isDepartureCrossing(mission, id, rwy)
      )
        return null;
    }
    const allowed = arrival
      ? [
          'visual',
          'land',
          'goAround',
          'ground',
          'confirmLand',
          'sight',
          'missedDeparture',
          'unableExit',
          'cross',
          'crossGround',
          'crossHold',
          'hold',
          'again',
        ]
      : [
          'departureCheckIn',
          'hold',
          'cross',
          'crossHold',
          'lineup',
          'takeoff',
          'departure',
          'again',
        ];
    if (!allowed.includes(key)) return null;
  } else if (
    rwy !== undefined ||
    !legacyRadio(id) ||
    !entry.voices.includes(id)
  )
    return null;
  const text = entry.template(
    sayCall(mission?.fleet[id]?.callsign ?? id),
    rwy ? spokenRunway(rwy) : 'two seven',
    mission ? `${mission.airport.city} Tower` : 'Tower',
    holdRunway ? spokenRunway(holdRunway) : undefined,
  );
  return {
    kind: 'request',
    id,
    radio: key,
    text,
    ...(rwy ? { rwy } : {}),
    ...(holdRunway ? { holdRunway } : {}),
    ...(cause === undefined ? {} : { cause }),
  };
}
export function pilotCue(payload, registry = missions) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).some(
      (k) =>
        !['id', 'radio', 'cause', 'rwy', 'holdRunway', 'scenario'].includes(k),
    ) ||
    typeof payload.radio !== 'string' ||
    typeof payload.id !== 'string'
  )
    return null;
  const mission = radioMission(payload.id, payload.scenario, registry);
  if (!mission && !legacyRadio(payload.id, payload.scenario)) return null;
  const event = pilotMessage(
    payload.id,
    payload.radio,
    payload.cause,
    payload.rwy,
    mission,
    payload.holdRunway,
  );
  if (!event) return null;
  const style =
    {
      visual: 'visual for',
      departureCheckIn: 'departure check-in',
      hold: 'holding short',
      takeoff: 'takeoff',
      land: 'landing',
      confirmLand: 'confirm cleared',
      goAround: 'going around',
      requestCross: 'at charlie request',
      readyTaxi: 'push complete',
      again: 'say again',
      unableExit: 'unable',
    }[event.radio] || 'readback';
  const callsign = mission?.fleet[event.id]?.callsign ?? event.id;
  return {
    ...event,
    ...radioPerformance(event.text, style),
    readbackContext: { callsign },
    voiceIndex: voiceIndexes.get(callsign) ?? 0,
  };
}
