import type { ParsedClearance } from '../../simulation/types.ts';
import {
  isArrivalCrossing,
  isDepartureCrossing,
} from '../../scenarios/crossings.ts';
import type { PilotMessage } from './pilot-radio.ts';
import type { RadioMission } from '../../scenarios/radio.ts';
import {
  radioDigitWords,
  sayCall,
  spokenTaxiway,
} from './radio-performance.ts';
import { spokenRunway } from './runways.ts';

export type PilotQuery =
  | 'radioCheck'
  | 'sayAgain'
  | 'standby'
  | 'sayPosition'
  | 'readyImmediate'
  | 'ready'
  | 'readyTaxi'
  | 'readyDeparture'
  | 'reportReady'
  | 'reportDeparture';

function pilotQuery(words: string): PilotQuery | undefined {
  if (/^(?:are you (?:there|with me)|radio check)$/.test(words))
    return 'radioCheck';
  if (/^say again$/.test(words)) return 'sayAgain';
  if (/^stand ?by$/.test(words)) return 'standby';
  if (/^say (?:your )?position$/.test(words)) return 'sayPosition';
  if (
    /^(?:(?:(?:are )?you (?:guys )?)?ready for immediate|can you take (?:an )?immediate)(?: (?:departure|take ?off))?$/.test(
      words,
    )
  )
    return 'readyImmediate';
  const request =
    /^(?:(?:report|advise|call(?: me)?|let me know) when (?:(?:you re|you are) )?|(?:report|call) )ready(?: again)?(?: (for departure|for take ?off|for taxi|to taxi))?$/.exec(
      words,
    );
  const question =
    /^(?:(?:(?:are|were) )?you (?:guys )?)?ready(?: (for departure|for take ?off|for taxi|to taxi|to go))?(?: now)?$/.exec(
      words,
    );
  if (!request && !question) return;
  const target = (request ?? question)?.[1];
  if (target?.endsWith('taxi')) return 'readyTaxi';
  if (request) return target ? 'reportDeparture' : 'reportReady';
  return target ? 'readyDeparture' : 'ready';
}

export function parsePilotQuery(
  text: string,
  resolveAddress: (
    line: string,
  ) => { p: { id: string }; rest: string } | { error: string },
): ParsedClearance | undefined {
  if (
    !/\b(?:say +(?:again|(?:your +)?position)|stand[ -]?by|ready|can +you +take +(?:an +)?immediate|are +you +(?:there|with +me)|radio +check)\b/i.test(
      text,
    )
  )
    return;
  const readiness =
    /\bready\b/i.test(text) && !/\bready +for +immediate\b/i.test(text);
  const address = resolveAddress(text.replace(/[?？]+\s*$/, ''));
  if ('error' in address) return readiness ? undefined : address;
  const query = pilotQuery(address.rest);
  if (
    !query &&
    readiness &&
    !/^(?:report|advise|call|let me know|are you|were you|you|ready)\b/.test(
      address.rest,
    )
  )
    return;
  return query
    ? { id: address.p.id, pilotQuery: query }
    : { error: 'Say again with one complete request.' };
}

export type PilotPosition =
  | { final: number }
  | { taxiway: string }
  | { runway: string }
  | { holdingShort: string }
  | 'airborne'
  | 'gate'
  | 'ramp'
  | 'ground';

export function positionTaxiways(
  mission: RadioMission,
  id: string,
  runway: string,
) {
  const permission = mission.groundRadio?.get(id);
  return new Set([
    ...Object.keys(mission.airport.directions[runway]?.routes?.exits ?? {}),
    ...(permission?.routes.flatMap((route) => route.split(' ')) ?? []),
    ...(permission?.defaultEntry ? [permission.defaultEntry] : []),
  ]);
}

function finalReport(final: unknown, arrival: boolean, runway: string) {
  if (
    !arrival ||
    typeof final !== 'number' ||
    final < 0 ||
    final > 100 ||
    !Number.isInteger(final * 10)
  )
    return;
  const [whole, fraction] = final.toFixed(1).split('.');
  const distance =
    radioDigitWords(whole) +
    (fraction === '0' ? '' : ' point ' + radioDigitWords(fraction));
  return (
    distance +
    (final === 1 ? ' mile' : ' miles') +
    ' final, runway ' +
    spokenRunway(runway)
  );
}

function positionReport(
  mission: RadioMission,
  id: string,
  runway: string,
  position: unknown,
) {
  if (position === 'airborne') return 'Airborne';
  if (position === 'gate' && !mission.fleet[id].arrival) return 'At the gate';
  if (position === 'ramp') return 'On the ramp';
  if (position === 'ground') return 'On the ground';
  if (
    !position ||
    typeof position !== 'object' ||
    Object.keys(position).length !== 1
  )
    return;
  if ('final' in position)
    return finalReport(position.final, !!mission.fleet[id].arrival, runway);
  if ('taxiway' in position) {
    if (
      typeof position.taxiway === 'string' &&
      /^[A-Z][A-Z0-9]{0,2}$/.test(position.taxiway) &&
      positionTaxiways(mission, id, runway).has(position.taxiway)
    )
      return 'On taxiway ' + spokenTaxiway(position.taxiway);
    return;
  }
  const target =
    'runway' in position
      ? position.runway
      : 'holdingShort' in position
        ? position.holdingShort
        : undefined;
  if (
    typeof target !== 'string' ||
    (target !== runway &&
      !(mission.fleet[id].arrival
        ? isArrivalCrossing(mission, runway, target)
        : isDepartureCrossing(mission, id, target)))
  )
    return;
  return (
    ('runway' in position ? 'On runway ' : 'Holding short of runway ') +
    spokenRunway(target)
  );
}

export function parallelRunway(mission: RadioMission, rwy: string) {
  if (!/^[0-9]{2}[LR]$/.test(rwy)) return;
  const other = rwy.slice(0, 2) + (rwy.endsWith('L') ? 'R' : 'L');
  if (Object.hasOwn(mission.airport.directions, other)) return other;
}

export const pilotErrorCue = (key?: string) =>
  !!key &&
  ['confirmParallel', 'callCutOff', 'repeatTaxi', 'repeatTransfer'].includes(
    key,
  );

export const conversationCue = (key: string) =>
  pilotErrorCue(key) ||
  [
    'radioCheck',
    'standingBy',
    'sayPosition',
    'readyImmediate',
    'unableImmediate',
    'unableImmediateChecks',
    'readyTaxi',
    'waitingWeights',
    'willReportReady',
    'stillTaxiing',
  ].includes(key);

export function conversationMessage(
  mission: RadioMission,
  id: string,
  radio: string,
  rwy: string | undefined,
  position?: unknown,
): PilotMessage | null {
  if (
    !rwy ||
    mission.assignments.get(id) !== rwy ||
    (radio !== 'sayPosition' && position !== undefined)
  )
    return null;
  let body: string | undefined;
  if (radio === 'confirmParallel') {
    const parallel = parallelRunway(mission, rwy);
    if (parallel)
      body =
        'We copied runway ' +
        spokenRunway(parallel) +
        ', say again the clearance';
  }
  if (radio === 'callCutOff') body = 'You cut out after the runway, say again';
  if (radio === 'repeatTaxi')
    body = 'Missed the route, say again taxi instructions';
  if (radio === 'repeatTransfer')
    body = 'Missed the frequency, say again the handoff';
  if (radio === 'radioCheck') body = 'Affirm';
  if (radio === 'standingBy') body = 'Standing by';
  if (radio === 'sayPosition')
    body = positionReport(mission, id, rwy, position);
  body ??= departureReply(mission, id, radio);
  return body
    ? {
        kind: 'reply',
        id,
        radio,
        rwy,
        ...(position !== undefined
          ? { position: position as PilotPosition }
          : {}),
        text: body + ', ' + sayCall(mission.fleet[id].callsign ?? id) + '.',
      }
    : null;
}

function departureReply(mission: RadioMission, id: string, radio: string) {
  let body;
  if (!mission.fleet[id].arrival) {
    if (radio === 'readyTaxi') body = 'Ready for taxi';
    if (radio === 'waitingWeights' && mission.groundRadio?.get(id)?.pushback)
      body = "Still waiting for final weights, we'll call ready";
    if (radio === 'willReportReady') body = "We'll call ready for departure";
    if (radio === 'stillTaxiing') body = 'Still taxiing up';
    if (radio === 'readyImmediate') body = 'Ready for immediate departure';
    if (radio === 'unableImmediate') body = 'Unable immediate departure';
    if (radio === 'unableImmediateChecks')
      body = "Unable immediate departure, we'll call ready";
  }
  return body;
}
