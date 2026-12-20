import type { ParsedClearance } from '../../simulation/types.ts';
import { OPS } from './layout.ts';
import {
  cleanInstruction,
  matchRadioCallsigns,
  mostlyNonLatin,
  normalizeTowerAddress,
  removeCallsigns,
  resolveRadioCorrection,
  unknownCallsign,
} from '../../radio/phraseology/tower-clearance.ts';
export { sayCall } from '../../radio/phraseology/radio-performance.ts';

const correctionStart =
  /^(?:cross|hold|exit|vacate|turn off|contact|switch to|go over to|go around|continue|runway|rwy|clear(?:ed)?|line up|resume|taxi|push|stop|follow)\b/i;

export function parse(
  raw: string,
  planes: Parameters<typeof normalizeTowerAddress>[1],
): ParsedClearance {
  if (mostlyNonLatin(raw))
    return {
      error: 'Say again. The transmission was not clear enough to read.',
    };

  const corrected = resolveRadioCorrection(
    normalizeTowerAddress(raw, planes, ['brookhaven']),
    planes,
    false,
    correctionStart,
  );
  if (corrected.error) return corrected;
  raw = normalizeTowerAddress(corrected.text, planes, ['brookhaven']);
  const words = cleanInstruction(raw, false);
  if (
    /\b(?:not|don t|no|negative|disregard|cancel|correction|except|unless|after|before)\b/.test(
      words,
    )
  )
    return {
      error:
        'Say again. Conditional, negative, and cancelled instructions are not supported on this frequency.',
    };
  const { s, matches } = matchRadioCallsigns(
    words.replace(/\brunway twenty[- ]seven\b/g, 'runway 27'),
    planes,
    false,
  );
  if (/\bfollow\b/.test(s)) {
    if (matches.length !== 2 || matches[0].id === matches[1].id)
      return { error: 'Say again both callsigns for the traffic sequence.' };
    const [follower, leader] = matches;
    const between = s
      .slice(follower.hit.index + follower.hit[0].length, leader.hit.index)
      .trim();
    const after = s.slice(leader.hit.index + leader.hit[0].length).trim();
    if (
      follower.hit.index !== 0 ||
      !/^(?:number 2 )?follow$/.test(between) ||
      (after &&
        !/^(?:runway 27 cleared to land|cleared to land(?: runway 27)?)$/.test(
          after,
        ))
    )
      return {
        error: 'Say again the traffic to follow and any landing clearance.',
      };
    return {
      id: follower.id,
      action: after ? 'followLand' : 'follow',
      destination: leader.id,
    };
  }
  if (!matches.length) return unknownCallsign(raw);
  if (new Set(matches.map((m) => m.id)).size > 1)
    return { error: 'Say again. More than one callsign was heard.' };
  const [{ id }] = matches;
  const body = removeCallsigns(s, matches);
  if (/\b(?:confirm|verify|say again|repeat)\b/.test(body))
    return { id, error: 'Say again. State the instruction directly.' };
  const runways = [
    ...body.matchAll(/\b(?:runway|rwy)\s*(\d+)(?:\s+(left|right|center))?\b/g),
  ];
  if (runways.some((m) => m[1] !== '27' || m[2]))
    return { error: 'Say again runway. Runway two seven is active.' };
  if (/\b(?:left|right|center) runway\b/.test(body))
    return { error: 'Say again runway. Runway two seven is active.' };
  // One deliberately bounded compound clearance: Alpha to the north stand via Charlie.
  if (/\bnorth parking\b/.test(body)) {
    if (
      /^taxi to north parking via (?:taxiway )?(?:alpha|alfa) cross runway 27 at (?:taxiway )?charlie$/.test(
        body,
      )
    )
      return { id, action: 'northTaxi' };
    return {
      id,
      error: 'Say again North Parking route and crossing at Charlie.',
    };
  }
  // Treat the trailing handoff as a separate ordered act, not a second target.
  // Consume the complete phrase so a partial or ambiguous clearance cannot move anything.
  const chained = body.match(
    /^((?:cross (?:runway )?27(?: (?:at|via) (?:taxiway )?charlie)?|(?:exit|vacate|turn off)(?: (?:at|via))?(?: taxiway)? (?:bravo|delta))) (?:(?:and )?then |and )?((?:contact|switch to) ground(?: 121 (?:point|decimal) 7(?:0{0,2})?)?)$/,
  );
  if (chained) {
    const head = chained[1],
      action = head.startsWith('cross')
        ? 'cross'
        : head.endsWith('bravo')
          ? 'exitBravo'
          : 'exitDelta';
    return { id, action, then: 'handoffGround' };
  }
  const xs: [RegExp, string][] = [
    [/\bgo around\b/, 'around'],
    [/\bcontinue(?: approach)?\b(?! taxi)/, 'continue'],
    [
      /\b(?:cleared|clear)(?: for| to)? (?:takeoff|take off|take-off)\b/,
      'takeoff',
    ],
    [/\b(?:cleared|clear)(?: to| for)? land\b/, 'land'],
    [/\bline up and wait\b/, 'lineup'],
    [/\bcross (?:runway )?(?:27|the runway)\b/, 'cross'],
    [/\bhold short\b/, 'hold'],
    [/\b(?:hold position|stop (?:taxiing|where you are))\b/, 'holdpos'],
    [/\b(?:resume taxi|continue taxi(?:ing)?)\b/, 'resume'],
    [/\b(?:exit|vacate|turn off)\b/, 'exit'],
    [/\btaxi\b/, 'taxi'],
    [/\b(?:pushback|push back|push and start)\b/, 'push'],
    [/\b(?:contact|switch to) departure\b/, 'handoff'],
    [/\b(?:contact|switch to) ground\b/, 'handoffGround'],
  ];
  let found = xs.filter(([r]) => r.test(body));
  if (found.some(([, a]) => a === 'resume'))
    found = found.filter(([, a]) => a !== 'taxi');
  if (
    found.length === 2 &&
    found.some(([, a]) => a === 'taxi') &&
    found.some(([, a]) => a === 'hold')
  )
    found = found.filter(([, a]) => a === 'taxi');
  if (
    found.some(([, a]) => a === 'taxi') &&
    /\bvia\b/.test(body) &&
    (!/\bvia (?:taxiway )?(?:alpha|alfa|a)\b/.test(body) ||
      /\b(?:bravo|charlie|delta|echo)\b/.test(body))
  )
    return { error: 'Unable. Only taxiway Alpha is in service.' };
  if (found.length !== 1)
    return {
      error: 'Say again. That instruction or combination is not supported.',
      dialogue: true,
    };
  const action = found[0][1];
  if (
    action === 'cross' &&
    id === OPS &&
    /\b(?:at|via)\b/.test(body) &&
    !/\b(?:at|via) (?:taxiway )?charlie\b/.test(body)
  )
    return {
      error: 'Airport Four is holding at Charlie. Say again crossing point.',
    };
  if (
    action === 'handoff' &&
    /\b(?:point|decimal)\b/.test(body) &&
    !/\b124 (?:point|decimal) 7(?:0{0,2})\b/.test(body)
  )
    return { error: 'Say again departure frequency.' };
  if (
    action === 'handoffGround' &&
    /\b(?:point|decimal)\b/.test(body) &&
    !/\b(?:ground |121 )(?:point|decimal) 7(?:0{0,2})\b/.test(body)
  )
    return { error: 'Say again ground frequency.' };
  if (action === 'taxi' && /\btaxi to\b/.test(body)) {
    const dest = body.match(/\btaxi to(?: the)? (parking|runway 27)\b/)?.[1];
    if (!dest) return { id, error: 'Unable, taxi destination not available.' };
    return { id, action, destination: dest === 'parking' ? 'park' : 'hold' };
  }
  if (action === 'exit') {
    const exits = [...body.matchAll(/\b(bravo|delta)\b/g)].map((m) => m[1]);
    if (exits.length !== 1) return { id, error: 'Say again exit.' };
    return { id, action: exits[0] === 'bravo' ? 'exitBravo' : 'exitDelta' };
  }
  return { id, action };
}
