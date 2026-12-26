import {
  formatRadioPerformance,
  sayCall,
  type RadioStyle,
} from './radio-performance.ts';
import type { RadioMission as Mission } from '../../scenarios/radio.ts';
import {
  canReturnGround,
  isArrivalCrossing,
  isDepartureCrossing,
  isDepartureCrossingSequence,
} from '../../scenarios/crossings.ts';
import type { ShiftEvent } from '../../simulation/types.ts';
import { variantTemplate, type Phrasing } from './variations.ts';
import { acknowledgements, reports } from './reports.ts';
import { pacedReadbacks, canUsePacedReadback } from './pace.ts';
import { spokenRunway } from './runways.ts';
import {
  authorizedDepartureEntry,
  departureEntryQualifier,
  includesDepartureEntry,
} from './departure-entry.ts';

function crossingReadback(
  callsign: string,
  runways: string[],
  holdRunway?: string,
) {
  const clauses = runways.map(
    (runway, i) => `${i === 0 ? 'Cross' : 'cross'} ${runway}`,
  );
  if (holdRunway) clauses.push(`hold short ${holdRunway}`);
  return [...clauses, callsign].join(', ') + '.';
}

export interface PilotPhrase {
  template(
    callsign: string,
    runway: string,
    station: string,
    holdRunway?: string,
  ): string;
  source: { url: string; locator: string; transcription: string };
  category: 'normal' | 'unusual';
  causes?: readonly string[];
}
export type PilotMessage = ShiftEvent & { id: string; radio: string };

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
const docket = (id: keyof typeof files, page: number) =>
  'https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=.PDF&FileName=' +
  encodeURIComponent(files[id]) +
  '&ID=' +
  id +
  '#page=' +
  page;
const observed = (url: string, locator: string, transcription = 'human') =>
  Object.freeze({ url, locator, transcription });
const line = (
  template: PilotPhrase['template'],
  source: PilotPhrase['source'],
): PilotPhrase =>
  Object.freeze({
    template,
    source,
    category: 'normal',
  });
const unusual = (base: PilotPhrase, ...causes: string[]): PilotPhrase =>
  Object.freeze({
    ...base,
    category: 'unusual',
    causes: Object.freeze(causes),
  });
const anc = docket(40382822, 5),
  den = docket(40466706, 16),
  full = docket(40311942, 2),
  bmi = docket(40221514, 2);
const kagc =
  'https://huggingface.co/datasets/twangodev/tartanaviation-atc-labels';
// Reviewed templates only. The closed slots are station, runway,
// crossing point and the active aircraft's identity. Do not compose phrases
// from free text or mirror unreviewed ATC utterances.
export const pilotPhrases: Readonly<Record<string, PilotPhrase>> =
  Object.freeze({
    visual: line(
      (c, runway) => 'Tower, ' + c + ', visual for ' + runway + '.',
      observed(
        den,
        'Denver tower PDF page 16, GLA6064 pilot check-in; omit greeting and position fix',
      ),
    ),
    departureCheckIn: line(
      (c, runway, station) =>
        `${station}, ${c}, holding short of runway ${runway}.`,
      observed(
        'https://www.ntsb.gov/investigations/AccidentReports/Reports/AIR2402.pdf#page=15',
        'Austin AIR-24-02 section 1.1, 06:38:47 pilot reports short of runway on first contact with local control; use requested tower address and hold-short wording',
        'user-requested-wording',
      ),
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
    ),
    land: line(
      (c, runway) => 'Runway ' + runway + ', cleared to land, ' + c + '.',
      observed(
        bmi,
        'Bloomington PDF page 2, MES3294 landing readback; omit acknowledgment filler',
      ),
    ),
    confirmLand: line(
      (c, runway) =>
        'Confirm cleared to land, runway ' + runway + ', ' + c + '.',
      observed(
        kagc,
        'kagc/04-29-22/106/4, ASR landing clarification candidate; Arthur selected this wording',
        'asr-user-reviewed-wording',
      ),
    ),
    goAround: unusual(
      line(
        (c, runway) => c + ', going around.',
        observed(
          full,
          'Fullerton local transcript PDF page 2, N321AL pilot acknowledges go-around',
        ),
      ),
      'ordered',
      'occupied-runway',
      'no-landing-clearance',
    ),
    cross: line(
      (c, runway) => 'Crossing ' + runway + ', ' + c + '.',
      observed(
        anc,
        'Anchorage PDF page 5, A10 crossing readback; reuse intact crossing clause',
      ),
    ),
    crossGround: line(
      (c, runway) => 'Cross ' + runway + ' and over to ground, ' + c + '.',
      observed(
        docket(398516, 78),
        'San Francisco tower PDF page 78, 18:21:29 UTC United 697 crossing and ground readback; replace callsign, omit thanks',
      ),
    ),
    crossHold: line(
      (c, runway, _station, holdRunway) =>
        crossingReadback(c, [runway], holdRunway),
      observed(
        docket(19706523, 27),
        'Grand Junction PDF page 27, hold-short readback paired with the crossing clause',
        'user-requested-wording',
      ),
    ),
    ground: line(
      (c, runway) => 'Over to ground, ' + c + '.',
      observed(
        docket(398516, 77),
        'San Francisco tower PDF page 77, UAL697 handoff readback; reuse intact frequency-change clause only',
      ),
    ),
    departure: line(
      (c, runway) => 'Switch to departure, ' + c + '.',
      observed(
        anc,
        'Anchorage PDF page 5, AER21 explicitly acknowledges tower handoff to departure; omit greeting',
      ),
    ),
    missedDeparture: unusual(
      line(
        (c, runway) => 'Switch to departure, ' + c + '.',
        observed(
          anc,
          'Anchorage PDF page 5, AER21 handoff readback reused for an instructed missed-approach frequency change',
        ),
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
    ),
  });

const approved: Record<string, Omit<PilotPhrase, 'source'>> = {
  ...pilotPhrases,
  ...reports,
  ...acknowledgements,
  ...pacedReadbacks,
  goAhead: { category: 'normal', template: (c) => 'Go ahead, ' + c + '.' },
  confirmLineup: {
    category: 'normal',
    template: (c, r) =>
      'Confirm line up and wait, runway ' + r + ', ' + c + '?',
  },
  alreadyLined: {
    category: 'normal',
    template: (c, r) => 'Already in position, runway ' + r + ', ' + c + '.',
  },
  continue: {
    category: 'normal',
    template: (c) => 'Continuing approach, ' + c + '.',
  },
};
function authorizedRunway(
  mission: Mission,
  id: string,
  key: string,
  rwy: string,
  holdRunway?: string,
) {
  if (key === 'crossHold' ? !holdRunway : holdRunway !== undefined)
    return false;
  const assigned = mission.assignments.get(id);
  if (!assigned) return false;
  const arrival = !!mission.fleet[id].arrival;
  if (key === 'expediteCrossing')
    return arrival
      ? isArrivalCrossing(mission, assigned, rwy)
      : isDepartureCrossing(mission, id, rwy);
  if (arrival) {
    const crossing = [
      'cross',
      'crossGround',
      'crossHold',
      'hold',
      'requestCrossing',
      'crossingReminder',
    ].includes(key);
    if (
      crossing
        ? !isArrivalCrossing(mission, assigned, rwy, holdRunway)
        : assigned !== rwy
    )
      return false;
  } else if (key === 'crossHold') {
    if (!isDepartureCrossingSequence(mission, id, [rwy], holdRunway))
      return false;
  } else if (key === 'crossGround') {
    return (
      canReturnGround(mission, id) && isDepartureCrossing(mission, id, rwy)
    );
  } else if (key === 'ground') {
    return assigned === rwy && canReturnGround(mission, id);
  } else if (
    ['cross', 'departureCrossingCheckIn'].includes(key) ||
    assigned !== rwy
  ) {
    if (
      !['cross', 'hold', 'departureCrossingCheckIn'].includes(key) ||
      !isDepartureCrossing(mission, id, rwy)
    )
      return false;
  }
  if (Object.hasOwn(pacedReadbacks, key))
    return canUsePacedReadback(key, arrival);
  const allowed = arrival
    ? [
        'visual',
        'runwayTraffic',
        'requestGround',
        'requestCrossing',
        'crossingReminder',
        'missedExit',
        'land',
        'continue',
        'goAround',
        'ground',
        'confirmLand',
        'missedDeparture',
        'unableExit',
        'cross',
        'crossGround',
        'crossHold',
        'hold',
        'unablePlan',
        'disregard',
        'again',
        'goAhead',
      ]
    : [
        'departureCheckIn',
        'departureCrossingCheckIn',
        'needTime',
        'checksComplete',
        'readyAgain',
        'stillLined',
        'requestDeparture',
        'hold',
        'cross',
        'crossHold',
        'lineup',
        'confirmLineup',
        'alreadyLined',
        'takeoff',
        'cancelTakeoff',
        'disregard',
        'departure',
        'unablePlan',
        'again',
        'goAhead',
      ];
  return allowed.includes(key);
}

function departureSequenceMessage(
  mission: Mission,
  id: string,
  rwy: string | undefined,
  crossingRunways: string[] | undefined,
  holdRunway?: string,
): PilotMessage | null {
  if (
    !rwy ||
    rwy !== mission.assignments.get(id) ||
    mission.fleet[id].arrival ||
    !crossingRunways ||
    crossingRunways.length < 2 ||
    !isDepartureCrossingSequence(mission, id, crossingRunways, holdRunway)
  )
    return null;
  return {
    kind: 'request',
    id,
    radio: 'crossSequence',
    rwy,
    crossingRunways,
    ...(holdRunway === undefined ? {} : { holdRunway }),
    text: crossingReadback(
      sayCall(mission.fleet[id].callsign ?? id),
      crossingRunways.map(spokenRunway),
      holdRunway ? spokenRunway(holdRunway) : undefined,
    ),
  };
}

export function pilotMessage(
  id: string,
  key?: string,
  cause?: string,
  rwy?: string,
  mission?: Mission,
  holdRunway?: string,
  phrasing?: Phrasing,
  crossingRunways?: string[],
  departureEntry?: string,
): PilotMessage | null {
  if (!mission || !key) return null;
  if (
    departureEntry !== undefined &&
    (!includesDepartureEntry(key) ||
      !authorizedDepartureEntry(mission, id, rwy, departureEntry))
  )
    return null;
  if (key === 'crossSequence')
    return cause === undefined && phrasing === undefined
      ? departureSequenceMessage(mission, id, rwy, crossingRunways, holdRunway)
      : null;
  if (crossingRunways !== undefined || !Object.hasOwn(approved, key))
    return null;
  if (!rwy || !authorizedRunway(mission, id, key, rwy, holdRunway)) return null;
  const entry = approved[key];
  const template = phrasing ? variantTemplate(key, phrasing) : entry.template;
  if (!template) return null;
  const message = renderPilotPhrase(
    { ...entry, template },
    id,
    key,
    cause,
    mission.fleet[id].callsign ?? id,
    rwy,
    mission.airport.city + ' Tower',
    holdRunway,
    departureEntry,
  );
  return message && phrasing ? { ...message, phrasing } : message;
}

export function renderPilotPhrase(
  entry: Omit<PilotPhrase, 'source'>,
  id: string,
  key: string,
  cause: string | undefined,
  callsign: string,
  runway: string,
  station: string,
  holdRunway?: string,
  departureEntry?: string,
): PilotMessage | null {
  if (
    entry.category === 'unusual'
      ? cause === undefined || !entry.causes?.includes(cause)
      : cause !== undefined
  )
    return null;
  const text = entry.template(
    sayCall(callsign),
    spokenRunway(runway) + departureEntryQualifier(departureEntry),
    station,
    holdRunway ? spokenRunway(holdRunway) : undefined,
  );
  return {
    kind: 'request',
    id,
    radio: key,
    text,
    rwy: runway,
    ...(holdRunway ? { holdRunway } : {}),
    ...(departureEntry ? { departureEntry } : {}),
    ...(cause === undefined ? {} : { cause }),
  };
}
export function pilotDelivery(
  event: PilotMessage,
  callsign: string,
  voiceIndex: number,
  delivery?: RadioStyle,
) {
  const styles: Record<string, RadioStyle> = {
    groundTaxiRequest: 'checkIn',
    groundBlockedTaxi: 'clarification',
    groundCrossingRequest: 'checkIn',
    groundTowerRequest: 'checkIn',
    visual: 'checkIn',
    departureCheckIn: 'checkIn',
    confirmLand: 'clarification',
    needTime: 'unable',
    checksComplete: 'checkIn',
    readyAgain: 'checkIn',
    stillLined: 'clarification',
    requestDeparture: 'clarification',
    requestGround: 'clarification',
    requestCrossing: 'checkIn',
    departureCrossingCheckIn: 'checkIn',
    crossingReminder: 'clarification',
    runwayTraffic: 'clarification',
    missedExit: 'unable',
    goAround: 'goAround',
    again: 'clarification',
    goAhead: 'clarification',
    confirmLineup: 'clarification',
    alreadyLined: 'clarification',
    unableExit: 'unable',
    unablePlan: 'unable',
  };
  return {
    ...event,
    ...formatRadioPerformance(
      event.text,
      delivery ?? styles[event.radio] ?? 'readback',
    ),
    readbackContext: {
      callsign,
      ...(event.departureEntry ? { departureEntry: event.departureEntry } : {}),
    },
    voiceIndex,
  };
}
