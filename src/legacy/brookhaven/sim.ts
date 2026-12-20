import type {
  Aircraft,
  CommandResult,
  Performance,
  Shift,
} from '../../simulation/types.ts';
// World owns time, scenario seeds, traffic observations, commit and scoring.
import {
  ARR,
  DEP,
  OPS,
  AIRCRAFT,
  FINAL_X,
  GUARD_X,
  CROSSING,
  AIRLINE_ARRIVAL,
  insideRunwayEnvelope,
} from './layout.ts';
import { pilotMessage, pilotPhrases } from './pilot-radio.ts';
import { clearance, plan, observe } from './pilot.ts';
import {
  advanceAircraft,
  resolveMotionTransitions,
} from '../../simulation/movement/aircraft-dynamics.ts';
import { appendShiftEvent as event } from '../../simulation/events.ts';
export { event };
export { ARR, DEP, OPS, AIRCRAFT, airport } from './layout.ts';
export { parse, sayCall } from './phraseology.ts';
export { available, instruction, labels, options } from './pilot.ts';
const markings = {
  [DEP]: { type: 'B738', strip: 'B738 · DEPARTURE', stripIdent: 'UAL2083' },
  [ARR]: { type: 'A320', strip: 'A320 · ARRIVAL', stripIdent: 'JBU217' },
  'DELTA 639': {
    type: 'BCS1',
    strip: 'BCS1 · DEPARTURE',
    stripIdent: 'DAL639',
  },
  [AIRLINE_ARRIVAL]: {
    type: 'A319',
    strip: 'A319 · ARRIVAL',
    stripIdent: 'AAL305',
  },
  [OPS]: {
    type: 'OPS',
    strip: 'OPS · FIELD VEHICLE',
    stripIdent: 'OPS4',
    vehicle: true,
  },
};
const P = (
  id: string,
  x: number,
  z: number,
  phase: string,
  color: string,
  overrides: Partial<Performance> = {},
): Aircraft => ({
  id,
  rwy: '27',
  ...markings[id],
  x,
  z,
  y: 0,
  heading: Math.PI,
  phase,
  color,
  spd: 0,
  groundSpeed: 0,
  route: [],
  clear: null,
  perf: { ...AIRCRAFT[id], ...overrides },
});
function arrival(
  id: string,
  x: number,
  colour: string,
  overrides?: Partial<Performance>,
) {
  const p = P(id, x, 0, 'final', colour, overrides);
  p.arrival = true;
  p.spd = p.perf.approach;
  p.y = (x - FINAL_X) * 0.09;
  return p;
}
const scenariosSeed = {
  evening: { arrival: {}, nextAt: 78 },
  field: { arrival: {}, nextAt: 78, vehicle: true },
  sequence: { arrival: {}, nextAt: Infinity, second: true },
  late: { arrival: { approach: 62, brake: 1.45 }, nextAt: 30 },
};
export function fresh(mode = 'evening'): Shift {
  if (!Object.hasOwn(scenariosSeed, mode)) mode = 'evening';
  const seed = scenariosSeed[mode];
  const s: Shift = {
    mode,
    seed,
    t: 0,
    planes: {
      [DEP]: P(DEP, 890, 69, 'holding', '#5cb8e0'),
      [ARR]: arrival(ARR, 3740, '#e8a477', seed.arrival),
      'DELTA 639': P('DELTA 639', -260, 310, 'gate', '#a9b6db'),
    },
    events: [],
    score: 0,
    moved: 0,
    conflicts: 0,
    activeConflict: false,
    spawned: false,
    finished: false,
  };
  if (seed.second) {
    s.spawned = true;
    s.planes[AIRLINE_ARRIVAL] = arrival(AIRLINE_ARRIVAL, 4700, '#91d6be');
  }
  if (seed.vehicle)
    s.planes[OPS] = {
      ...P(OPS, CROSSING.x, CROSSING.south, 'vehiclehold', '#efc276'),
      heading: -Math.PI / 2,
    };
  return s;
}

export function pilotEvent(
  s: Shift,
  id: string,
  key: string,
  kind = 'request',
  cause?: string,
) {
  const m = pilotMessage(id, key, cause);
  if (
    !m ||
    (pilotPhrases[key].category === 'unusual' &&
      s.planes[id]?.phase !== 'goaround')
  )
    return;
  s.events.push({ ...m, kind, t: s.t });
}
export function blocksRunway(p) {
  if (
    [
      'final',
      'goaround',
      'departed',
      'resequence',
      'crossed',
      'parked',
    ].includes(p.phase)
  )
    return false;
  return insideRunwayEnvelope(p);
}
function holdsReservation(p) {
  return (
    blocksRunway(p) ||
    p.phase === 'turning' ||
    p.phase === 'crossing' ||
    (p.phase === 'final' && p.x <= GUARD_X && p.clear === 'land')
  );
}
const GAME_ENTRY_GAP = 110;
function crossingSeparate(q) {
  return (
    q.kind !== 'landing' &&
    ['turning', 'lined'].includes(q.phase) &&
    q.clear === 'lineup' &&
    q.x > CROSSING.x + GAME_ENTRY_GAP
  );
}
function runwayClaimed(planes, p, crossing = false) {
  return planes.some(
    (q) =>
      q.id !== p.id &&
      holdsReservation(q) &&
      !(crossing && crossingSeparate(q)),
  );
}

// Brookhaven's only departure entry/line-up path stays at x >= 840.
// A landed arrival moving away past x=740 is clear of that path, even
// while still occupying the runway farther down. This is a game rule.
function lineupPartner(p, planes) {
  if (p.phase !== 'holding' || p.x < 885 || Math.abs(p.z - 69) > 10)
    return null;
  const others = planes.filter((q) => q !== p && holdsReservation(q));
  if (others.length !== 1) return null;
  const [q] = others;
  if (
    q.kind === 'landing' &&
    ['rolling', 'exiting'].includes(q.phase) &&
    q.y === 0 &&
    q.x < FINAL_X
  )
    return q.id;
  if (
    q.kind === 'departure' &&
    q.phase === 'rolling' &&
    q.spd > 0 &&
    q.x <= 850
  )
    return q.id;
  return null;
}
function separatedLineupPair(p, q) {
  return (
    p.lineupBehind === q.id &&
    p.clear === 'lineup' &&
    ['turning', 'lined'].includes(p.phase) &&
    p.x >= 839 &&
    (q.kind === 'departure'
      ? q.phase === 'rolling' && q.x <= 850 - GAME_ENTRY_GAP
      : ['rolling', 'exiting', 'runwaystop'].includes(q.phase) &&
        q.y === 0 &&
        q.x < FINAL_X)
  );
}
function separatedCrossingPair(p, q) {
  return (
    p.phase === 'crossing' &&
    Math.abs(p.x - CROSSING.x) < 1 &&
    crossingSeparate(q)
  );
}
function nearestAhead(planes, p) {
  const target = p.route[0];
  if (!target) return Infinity;
  const dx = target[0] - p.x,
    dz = target[1] - p.z,
    d = Math.hypot(dx, dz);
  if (d <= 0.01) return Infinity;
  let nearest = Infinity;
  for (const q of planes) {
    if (
      q.id === p.id ||
      q.y > 4 ||
      ['departed', 'resequence', 'crossed', 'goaround'].includes(q.phase)
    )
      continue;
    const tx = q.x - p.x,
      tz = q.z - p.z,
      along = (tx * dx + tz * dz) / d;
    if (along > 0 && Math.abs(tx * dz - tz * dx) / d < 26)
      nearest = Math.min(nearest, along);
  }
  return nearest;
}
function makeDraft(p: Aircraft) {
  return {
    ...p,
    perf: p.perf!,
    route: [...p.route],
    ...(Array.isArray(p.skipped) ? { skipped: [...p.skipped] } : {}),
  };
}
const northGoal = (p) => ['northCross', 'northPark'].includes(p.goal);
export function visibleLead(p, q) {
  return (
    !!p &&
    !!q &&
    p.phase === 'final' &&
    q.phase === 'final' &&
    q.id !== p.id &&
    p.x - q.x > 0 &&
    p.x - q.x <= 2300 &&
    Math.abs(p.z - q.z) < 55
  );
}
export function followChoices(s: Shift, id: string) {
  return Object.values(s.planes)
    .filter((q) => visibleLead(s.planes[id], q))
    .sort((a, b) => b.x - a.x)
    .map((q) => q.id);
}
export function command(
  s: Shift,
  id: string,
  a: string,
  destination?: string,
  then?: string,
): CommandResult {
  const p = s.planes[id];
  if (!p || s.finished) return { error: 'Unable in our current position.' };
  if (
    then &&
    (then !== 'handoffGround' ||
      !['exitBravo', 'exitDelta'].includes(a) ||
      (p.kind !== 'landing' && p.phase !== 'final'))
  )
    return {
      error: 'Unable, that instruction combination is not available here.',
    };
  const draft = makeDraft(p);
  const planes = Object.values(s.planes),
    lead = s.planes[destination];
  const partner = a === 'lineup' ? lineupPartner(p, planes) : null;
  const leading = partner ? s.planes[partner] : null;
  const result = clearance(draft, a, destination, {
    runwayBusy: runwayClaimed(planes, p, a === 'cross') && !partner,
    northFree: !planes.some((q) => q !== p && northGoal(q)),
    lead: visibleLead(p, lead) ? lead : null,
  });
  if (result.error) return result;
  if (then) draft.afterVacate = then;
  if (a === 'lineup') {
    draft.lineupBehind = partner;
    if (leading?.kind === 'departure' && leading.x > 850 - GAME_ENTRY_GAP)
      draft.phase = 'lineupwait';
  }
  if (a === 'takeoff') draft.lineupBehind = null;
  resolveMotionTransitions(draft);
  Object.assign(p, draft);
  s.moved += result.moved;
  s.score += result.score;
  if (result.radio) pilotEvent(s, id, result.radio, 'clearance', result.cause);
  else event(s, 'info', 'Command applied: ' + result.text, id);
  return { text: result.text };
}
export function step(s: Shift, dt: number) {
  if (s.finished) return;
  s.t += dt;
  if (!s.spawned && s.t >= s.seed.nextAt) {
    s.spawned = true;
    const id = AIRLINE_ARRIVAL;
    s.planes[id] = arrival(id, 4180, '#91d6be');
    pilotEvent(s, id, 'visual');
  }
  // No draft is visible to any other aircraft this tick. One runway reservation
  // wins if two newly cleared arrivals cross the short-final guard together.
  const snapshot = Object.values(s.planes).sort((a, b) =>
    a.id < b.id ? -1 : +(a.id > b.id),
  );
  let first = null;
  if (!snapshot.some(holdsReservation)) {
    for (const p of snapshot) {
      if (
        p.phase !== 'final' ||
        p.clear !== 'land' ||
        p.x - p.spd * dt > GUARD_X
      )
        continue;
      if (!first || p.x < first.x) first = p;
    }
  }
  const crossingCandidate = first
    ? null
    : snapshot.find(
        (p) => p.phase === 'taxicrosshold' && !runwayClaimed(snapshot, p, true),
      );
  const pending = snapshot.map((p) => {
    const candidate = snapshot.find((q) => q.id === p.follow);
    const lead = p.follow && visibleLead(p, candidate) ? candidate : null;
    const leadState = !p.follow
      ? null
      : lead || ['rolling', 'exiting', 'runwaystop'].includes(candidate?.phase)
        ? 'tracked'
        : ['vacated', 'taxi', 'parked', 'taxicrosshold', 'crossing'].includes(
              candidate?.phase,
            )
          ? 'clear'
          : 'lost';
    const view = {
      time: s.t,
      trafficDistance: nearestAhead(snapshot, p),
      lead,
      leadState,
      crossingSlot: crossingCandidate?.id === p.id,
      runwayBusy:
        runwayClaimed(snapshot, p, p.phase === 'taxicrosshold') ||
        !!(first && first.id !== p.id),
    };
    const next = makeDraft(p),
      control = plan(p, view);
    const motion = advanceAircraft(next, control, dt);
    const result = observe(next, view, control, motion);
    resolveMotionTransitions(next);
    return { p, next, result };
  });
  for (const { p, next, result } of pending) {
    Object.assign(p, next);
    s.score += result.score;
    s.moved += result.moved;
    s.conflicts += result.conflicts;
    for (const e of result.events) {
      if (e.radio) pilotEvent(s, e.id, e.radio, e.kind, e.cause);
      else event(s, e.kind, e.text, e.id);
    }
  }
  for (const p of snapshot)
    if (p.phase === 'lineupwait') {
      const entryBlocked = snapshot.some(
        (q) =>
          q !== p &&
          holdsReservation(q) &&
          !(
            q.id === p.lineupBehind &&
            q.kind === 'departure' &&
            q.phase === 'rolling' &&
            q.x <= 850 - GAME_ENTRY_GAP
          ),
      );
      if (!entryBlocked) p.phase = 'turning';
    }
  for (const p of snapshot)
    if (p.phase === 'vacated' && p.afterVacate) {
      const next = p.afterVacate;
      delete p.afterVacate;
      command(s, p.id, next);
    }
  const pp = Object.values(s.planes),
    onRunway = pp.filter(blocksRunway);
  let conflict = onRunway.some((p, i) =>
    onRunway
      .slice(i + 1)
      .some(
        (q) =>
          !(
            separatedLineupPair(p, q) ||
            separatedLineupPair(q, p) ||
            separatedCrossingPair(p, q) ||
            separatedCrossingPair(q, p)
          ),
      ),
  );
  for (let i = 0; i < pp.length; i++)
    for (let j = i + 1; j < pp.length; j++) {
      const p = pp[i],
        q = pp[j];
      if (
        !['resequence', 'departed', 'crossed'].includes(p.phase) &&
        !['resequence', 'departed', 'crossed'].includes(q.phase) &&
        p.y < 4 &&
        q.y < 4 &&
        Math.hypot(p.x - q.x, p.z - q.z) < 29
      )
        conflict = true;
    }
  if (conflict && !s.activeConflict) {
    s.conflicts++;
    s.score -= 100;
    event(
      s,
      'alert',
      'Loss of separation. Review the traffic sequence in your debrief.',
    );
  }
  s.activeConflict = conflict;
  if (s.t >= 300 || s.moved >= (s.mode === 'field' ? 5 : 4)) {
    s.finished = true;
    event(s, 'info', 'Shift complete.');
  }
}
