import { radioCallPattern } from '../radio/phraseology/radio-performance.ts';
import { normalizeTowerAddress } from '../radio/phraseology/tower-clearance.ts';
import type { createTower } from '../simulation/tower.ts';
import type { Aircraft, ParsedClearance, Shift } from '../simulation/types.ts';

type Tower = ReturnType<typeof createTower>;

// Only these conversational forms can be corroborated independently. Keep the
// entire remainder for the ordinary parser, including every restriction.
function operationalWords(text: string) {
  return text
    .replace(/^[ ,.;:!]+|[ ,.;:!]+$/g, '')
    .replace(
      /^(?:please|go ahead and|i(?:'d| would) like you to|you may|you can|you have permission to)[ ,]+/,
      '',
    )
    .replace(/[, ]+please$/, '')
    .replace(/\b(?:you are|you're) (?=cleared )/, '')
    .replace(/^cleared to (?=cross )/, '')
    .replace(/\b(cleared (?:to land|for takeoff)) on (?=runway )/, '$1 ')
    .replace(/\b(?:but )?stop short of /, 'hold short of ')
    .replace(
      /^(?:switch over to|make (?:the )?switch to|go over to|over to|get in touch with|give a call to|go talk to|talk to) /,
      'contact ',
    )
    .replace(/^continue (?:your|the) approach\b/, 'continue approach');
}

const unsafe =
  /[^a-z0-9 ,.;:!'’\s-]|\b(?:correction|make that|unless|if|after|until|before|behind|when|not|no|or|except|wind)\b|\b(?:and|then)[ ,.;:!]*$/i;
const frequency = /\b(?:point|decimal)\b|\.\d/i;

function corroborate(
  tower: Tower,
  planes: Shift['planes'],
  p: Aircraft,
  transcript: string,
  instruction: string,
) {
  const { city, code } = tower.mission.airport;
  const source = normalizeTowerAddress(transcript, planes, [city, code])
    .toLowerCase()
    .replaceAll('’', "'");
  const address = radioCallPattern(p.callsign);
  const hits = [...source.matchAll(address)];
  if (hits.length !== 1 || address.test(instruction)) return;
  const body = source.replace(address, '').trim();
  if (
    unsafe.test(body) ||
    unsafe.test(instruction) ||
    frequency.test(body) !== frequency.test(instruction)
  )
    return;
  const parse = (words: string) =>
    tower.parse(p.callsign + ' ' + words, planes);
  const heard = parse(operationalWords(body));
  if (heard.error || heard.id !== p.id) return;
  const proposal = parse(instruction);
  if (JSON.stringify(heard) === JSON.stringify(proposal)) return heard;
}

function context(p: Aircraft) {
  return JSON.stringify([
    p.callsign,
    p.phase,
    p.controller,
    p.rwy,
    p.clear,
    p.groundHandoff,
    p.groundLeg,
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
) {
  const p = state.planes[id]!;
  const initial = context(p);
  const sentAt = state.t;
  return (instruction: string): ParsedClearance | undefined => {
    if (
      state.t - sentAt > 12 ||
      state.planes[id] !== p ||
      context(p) !== initial ||
      tower.addressedPilot(transcript, state.planes) !== id ||
      !tower.pilotSituation(p)
    )
      return;
    return (
      corroborate(tower, state.planes, p, transcript, instruction) ?? {
        id,
        error: 'Say again the full instruction, including any restrictions.',
      }
    );
  };
}
