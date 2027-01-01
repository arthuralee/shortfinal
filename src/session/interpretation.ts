import {
  groundAddress,
  groundInstruction,
  groundWords,
  resolveTaxi,
  taxiParts,
  taxiRouteMatch,
} from '../simulation/ground-radio.ts';
import {
  radioCallPattern,
  taxiwayId,
} from '../radio/phraseology/radio-performance.ts';
import {
  requestBody,
  supportsTowerProposal,
  taxiEvidence,
} from './command-evidence.ts';
import { normalizeTowerAddress } from '../radio/phraseology/tower-clearance.ts';
import type { createTower } from '../simulation/tower.ts';
import type {
  Aircraft,
  Frequency,
  ParsedClearance,
  Shift,
} from '../simulation/types.ts';
import { mayIncludeAdvisory, operationalBody } from './advisory-evidence.ts';

type Tower = ReturnType<typeof createTower>;

function operationalWords(text: string) {
  return requestBody(groundWords(text))
    .replace(/\b(?:you are|you re) (?=cleared )/, '')
    .replace(/^cleared to (?=cross )/, '')
    .replace(/\b(cleared (?:to land|for takeoff)) on (?=runway )/, '$1 ')
    .replace(/\b(?:but )?stop short of /, 'hold short of ')
    .replace(
      /^(?:switch over to|make (?:the )?switch to|go over to|over to|get in touch with|go talk to|talk to|give (?:a )?call to|switch frequencies to) /,
      'contact ',
    )
    .replace(/^continue (?:your|the) approach\b/, 'continue approach');
}

const unsafe =
  /[^a-z0-9 ,.;:!'’\s-]|\b(?:correction|make that|unless|if|after|until|before|behind|when|not|no|or|except)\b|\b(?:and|then)[ ,.;:!]*$/i;
const frequency = /\b(?:point|decimal)\b|\.\d/i;

function corroborateTower(
  tower: Tower,
  { planes }: Shift,
  p: Aircraft,
  transcript: string,
  instruction: string,
  advisories?: string[],
) {
  const { city, code } = tower.mission.airport;
  const source = normalizeTowerAddress(transcript, planes, [city, code])
    .toLowerCase()
    .replaceAll('’', "'");
  const address = radioCallPattern(p.callsign);
  const hits = [...source.matchAll(address)];
  if (hits.length !== 1 || address.test(instruction)) return;
  const [hit] = hits;
  if (
    hit.index !== 0 &&
    /[a-z0-9]/.test(source.slice(hit.index + hit[0].length))
  )
    return;
  const original = source.replace(address, '').trim();
  if (advisories?.length) {
    const words = groundWords(original);
    if (
      Object.values(planes).some((other) =>
        radioCallPattern(other.callsign).test(words),
      )
    )
      return;
  }
  if (unsafe.test(original)) return;
  const body = operationalBody(transcript, original, advisories);
  if (
    !body ||
    unsafe.test(body) ||
    /\bwind\b/i.test(body) ||
    unsafe.test(instruction) ||
    /\b(?:traffic|caution|wind)\b/i.test(instruction) ||
    frequency.test(body) !== frequency.test(instruction)
  )
    return;
  const parse = (words: string) =>
    tower.parse(p.callsign + ' ' + words, planes);
  const proposal = parse(instruction);
  if (proposal.error || proposal.pilotQuery || proposal.id !== p.id) return;
  const words = requestBody(groundWords(body));
  if (supportsTowerProposal(words, proposal)) return proposal;
  // Preserve the airport-specific frequency, advisory and exit grammars.
  const heard = parse(operationalWords(body));
  if (!heard.error && heard.id === p.id && sameInstruction(heard, proposal))
    return proposal;
}

function sameInstruction(a: ParsedClearance, b: ParsedClearance) {
  return (
    a.id === b.id &&
    a.action === b.action &&
    a.pace === b.pace &&
    a.runway === b.runway &&
    a.holdRunway === b.holdRunway &&
    a.yieldAt === b.yieldAt &&
    a.trafficId === b.trafficId &&
    a.departureEntry === b.departureEntry &&
    a.destination === b.destination &&
    JSON.stringify(a.actions) === JSON.stringify(b.actions)
  );
}

// A successful parse proves a named runway or gate matches the assignment.
// Also compare whether it was spoken: the execution intent omits the target.
function taxiQualification(p: Aircraft, target: string | undefined) {
  if (!target || !p.arrival) return target ? p.rwy : undefined;
  const name = target.replace(/^the /, '');
  return taxiwayId(name.replace(/^(?:gate|stand) /, '')) || name;
}

function groundBody(tower: Tower, state: Shift, p: Aircraft, text: string) {
  if (unsafe.test(text)) return;
  const address = groundAddress(text, state.planes, tower.mission);
  if ('p' in address && address.p === p) return address.rest;
}

function groundEvidence(tower: Tower, state: Shift, p: Aircraft, rest: string) {
  if (/\bwind\b/.test(rest)) return;
  const body = operationalWords(rest);
  if (!body || body === 'taxi' || p.taxiReadyAt !== undefined) return;
  const choices = tower.actionOptions(p, state);
  const parts = taxiEvidence(body);
  if (parts && choices.some((c) => 'action' in c && c.action === 'taxi')) {
    const route = resolveTaxi(parts, p, choices, tower.mission);
    if (route.error || route.action !== 'taxi') return;
    return { body, heard: { ...route, id: p.id }, choices, parts };
  }
  const heard = groundInstruction(body, p, tower.mission, choices);
  if (heard.error || heard.id !== p.id) return;
  return { body, heard, choices, parts };
}

export function groundDialogue(
  tower: Tower,
  state: Shift,
  id: string,
  text: string,
) {
  const p = state.planes[id];
  if (!p || p.taxiReadyAt !== undefined) return;
  const body = groundBody(tower, state, p, text);
  if (
    !body ||
    (!mayIncludeAdvisory(body) && !groundEvidence(tower, state, p, body))
  )
    return;
  const situation = tower.pilotSituation(p, 'ground');
  if (situation) return { transmission: text, situation };
}

function corroborateGround(
  tower: Tower,
  state: Shift,
  p: Aircraft,
  text: string,
  instruction: string,
  advisories?: string[],
) {
  const original = groundBody(tower, state, p, text);
  if (!original) return;
  const rest = operationalBody(text, original, advisories);
  if (!rest) return;
  const evidence = groundEvidence(tower, state, p, rest);
  if (!evidence || unsafe.test(instruction)) return;
  const { body, heard, choices } = evidence;
  const words = groundWords(instruction);
  const proposal = groundInstruction(words, p, tower.mission, choices);
  if (proposal.error || !sameInstruction(heard, proposal)) return;
  if (frequency.test(body) !== frequency.test(words)) return;
  if (heard.action === 'reviseTaxi' && body !== words) return;
  if (heard.action === 'taxi') {
    const source = evidence.parts;
    const proposed = taxiParts(words);
    if (
      !source ||
      !proposed ||
      source.entry !== proposed.entry ||
      taxiQualification(p, source.target) !==
        taxiQualification(p, proposed.target)
    )
      return;
    const route = heard.destination;
    if (route) {
      const evidenceFor = (via?: string) =>
        via &&
        taxiRouteMatch(p, tower.mission, route, via, source.entry)?.spoken;
      if (evidenceFor(source.via) !== evidenceFor(proposed.via)) return;
    }
  }
  return proposal;
}

export function radioContext(p: Aircraft) {
  return JSON.stringify([
    p.callsign,
    p.phase,
    p.controller,
    p.rwy,
    p.clear,
    p.groundHandoff,
    p.groundLeg,
    p.groundRequest,
    p.taxiHeld,
    p.taxiwayHold,
    p.trafficSequence,
    p.pendingTaxi,
    p.taxiRoute,
    p.blockedTaxi,
    p.departureEntry,
    p.pushbackHeld,
    p.taxiReadyAt,
    p.willCallReady,
    p.readyAt,
    p.departureUrgency,
    p.expediteCrossing,
    p.expediteVacating,
    p.keepApproachSpeed,
    p.keepTaxiSpeed,
    p.arrivalGate?.gate,
    p.crossingRequest,
    p.holdShortRunway,
    p.crossingRunway,
    p.nextCrossingRunway,
    p.exitName,
    p.requestedExit,
    p.surfacePlan,
  ]);
}

// A moving aircraft can advance while the answer is in flight. Recheck the
// address and command context, then let the simulator decide feasibility now.
export function pendingInterpretation(
  tower: Tower,
  state: Shift,
  id: string,
  transcript: string,
  seat: Frequency = 'tower',
) {
  const p = state.planes[id]!;
  const initial = radioContext(p);
  const sentAt = state.t;
  return (
    instruction: string,
    advisories?: string[],
  ): ParsedClearance | undefined => {
    if (
      state.t - sentAt > 12 ||
      state.planes[id] !== p ||
      radioContext(p) !== initial ||
      (seat === 'tower' &&
        tower.addressedPilot(transcript, state.planes) !== id) ||
      !tower.pilotSituation(p, seat)
    )
      return;
    const check = seat === 'ground' ? corroborateGround : corroborateTower;
    return (
      check(tower, state, p, transcript, instruction, advisories) ?? {
        id,
        error: 'Say again the full instruction, including any restrictions.',
      }
    );
  };
}
