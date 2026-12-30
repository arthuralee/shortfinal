import assert from 'node:assert/strict';
import { sfo } from '../../airports/sfo/airport.ts';
import { session } from '../../session/registry.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { flightBoard } from '../../ui/flight-board.ts';
import { controllerTransmission } from '../../radio/controller-transmission.ts';
import { authorizeCue } from '../../server/voice.ts';
const sfoFresh = (id) => session(id).fresh();
const sfoParse = session(practice.id).parse;
const sfoStep = (s, dt) => session(s.mode).step(s, dt);
const sfoCommand: ReturnType<typeof session>['command'] = (s, ...args) =>
  session(s.mode).command(s, ...args);
const sfoOccupied = (s, rwy) => session(s.mode).occupied(s, rwy);
const sfoActivate = (s) => session(s.mode).activate(s);
const sfoClearance: ReturnType<typeof session>['clearance'] = (s, ...args) =>
  session(s.mode).clearance(s, ...args);
function stepToPhase(game, id, phase) {
  while (!game.finished && game.planes[id]?.phase !== phase)
    sfoStep(game, 0.05);
  assert.equal(game.planes[id]?.phase, phase, id);
}
const s = sfoFresh('sfoPacific');
const voice = (line, game = s): import('../types.ts').CommandResult => {
  const k = sfoParse(line, game.planes);
  return k.error
    ? { error: k.error }
    : k.actions
      ? sfoClearance(game, k.id, k.actions)
      : sfoCommand(game, k.id, k.action);
};
assert.equal(Object.keys(sfo.pavements).length, 4);
sfoActivate(s);
assert(
  voice('Singapore three two runway two eight left cleared to land').error,
);
assert(voice('Singapore 32 cleared to land').error);
assert(
  voice('Singapore 32 runway two eight right runway 27 cleared to land').error,
);
assert(voice('Singapore 32 runway 29 cleared to land').error);
assert.match(
  voice('Singapore three two runway two eight right cleared to land').text,
  /two eight right, cleared to land/i,
);
const unitedLineup =
  'United two thirty-four runway two eight left line up and wait';
assert.match(voice(unitedLineup).error, /with Ramp/);
stepToPhase(s, 'UNITED 234', 'holding');
assert.match(voice(unitedLineup).text, /line up and wait/i);
for (let i = 0; i < 2200; i++) {
  sfoStep(s, 0.05);
  const u = s.planes['UNITED 234'];
  if (u.phase === 'lined') break;
}
assert.equal(s.planes['UNITED 234'].phase, 'lined');
assert(sfoOccupied(s, '28L'));
assert(!sfoOccupied(s, '28R'));
assert.match(
  voice('United 234 runway 28L cleared for takeoff').text,
  /two eight left/i,
);
assert.equal(
  authorizeCue({
    scenario: practice.id,
    id: 'SINGAPORE 32',
    radio: 'land',
    rwy: '28X',
  }),
  null,
);
assert.equal(
  authorizeCue({
    scenario: practice.id,
    id: 'SINGAPORE 32',
    radio: 'land',
    rwy: '28R',
    text: 'insert new words',
  }),
  null,
);
assert.equal(
  authorizeCue({
    scenario: practice.id,
    id: 'SINGAPORE 32',
    radio: 'takeoff',
    rwy: '28R',
  }),
  null,
);
assert.equal(
  authorizeCue({
    scenario: practice.id,
    id: 'UNITED 2083',
    radio: 'takeoff',
    rwy: '28R',
  }),
  null,
);
assert.ok(
  authorizeCue({
    scenario: practice.id,
    id: 'SINGAPORE 32',
    radio: 'land',
    rwy: '28R',
  }).voice,
);
{
  const name = 'sfoPacific';
  const game = sfoFresh(name);
  sfoActivate(game);
  const expected = game.total;
  while (!game.finished) {
    for (const p of Object.values(game.planes)) {
      if (p.phase === 'final' && !p.clear)
        assert(sfoCommand(game, p.id, 'land').text);
      if (p.phase === 'holding' && !sfoOccupied(game, p.rwy))
        assert(sfoCommand(game, p.id, 'takeoff').text);
      if (p.holdShortRunway) assert(sfoCommand(game, p.id, 'cross').text);
      if (p.phase === 'vacated') {
        assert(p.motion.z >= 58);
        assert.equal(p.exitName, p.id === 'SINGAPORE 32' ? 'T' : 'D');
        assert(sfoCommand(game, p.id, 'handoffGround').text);
      }
      if (p.phase === 'airborne')
        assert(sfoCommand(game, p.id, 'handoff').text);
    }
    sfoStep(game, 0.05);
  }
  assert.deepEqual(
    { moves: game.moved, conflicts: game.conflicts },
    { moves: expected, conflicts: 0 },
    name +
      ' ' +
      JSON.stringify(Object.values(game.planes).map((p) => [p.id, p.phase])),
  );
  for (const e of game.events.filter((e) => e.radio))
    assert(
      authorizeCue({
        scenario: game.mode,
        id: e.id,
        radio: e.radio,
        rwy: e.rwy,
        ...(e.cause ? { cause: e.cause } : {}),
      }),
      e.text,
    );
}
const notCleared = sfoFresh('sfoPacific');
for (let i = 0; i < 1200; i++) sfoStep(notCleared, 0.05);
assert.equal(notCleared.planes['SINGAPORE 32'].phase, 'goaround');
assert(notCleared.events.some((e) => e.cause === 'no-landing-clearance'));
console.log(
  'PASS: Practice, exact runway parsing, departure hold and readbacks, rollout/ground handoff, all four movements and uncleared go-around.',
);

{
  const game = sfoFresh('sfoPacific');
  game.queue = [];
  delete game.planes['UNITED 234'];
  const p = game.planes['SINGAPORE 32'];
  p.callsign = 'SIA 32';
  const tower = session(game.mode);
  assert(tower.command(game, p.id, 'land').text);
  stepToPhase(game, p.id, 'vacated');
  assert.equal(p.exitName, 'T');
  const runway = '28L';
  const crossing = 'Singapore three two, cross runway two eight left';
  assert(tower.command(game, p.id, 'handoffGround').text);
  assert.equal(p.controller, 'ground');
  assert.equal(p.phase, 'taxi');
  assert(flightBoard(game).arrival.includes(p));
  assert(!tower.available(p).includes('cross'));
  assert(tower.transmit(game, crossing).error, 'wait for the return to Tower');
  stepToPhase(game, p.id, 'holdingCross');
  tower.step(game, 0.05);
  assert.equal(p.crossingRequest, runway);
  assert.equal(tower.pilotSituation(p)?.holdingShort, runway);
  assert.equal(tower.addressedPilot(crossing, game.planes), p.id);
  assert(tower.available(p).includes('cross'));
  assert.match(
    tower.command(game, p.id, 'handoffGround').error,
    /Still holding short of runway 28L/,
  );
  assert(tower.transmit(game, 'Singapore 32 contact NorCal departure').error);
  assert.equal(p.controller, 'tower');
  assert(!p.groundHandoff);
  assert(flightBoard(game).arrival.includes(p));
  const holding = [p.motion.x, p.motion.z];
  for (let i = 0; i < 200; i++) tower.step(game, 0.05);
  assert.deepEqual([p.motion.x, p.motion.z], holding);
  assert(!tower.occupied(game, runway));
  assert.equal(game.moved, 0);
  assert.equal(game.score, 0);
  const calls = game.events.filter((e) => e.radio === 'requestCrossing');
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.rwy, runway);
  assert.match(
    call.text,
    /back with you, holding short of runway two eight left, request crossing/,
  );
  assert(tower.currentReport(game, call));

  const click = controllerTransmission(p, 'cross', session(game.mode).mission);
  assert.equal(click.cue.rwy, runway);
  assert(authorizeCue(click.cue));
  const clickIntent = tower
    .actionOptions(p)
    .find(
      (intent) =>
        'actions' in intent &&
        intent.actions.length === 1 &&
        intent.actions[0].action === 'cross',
    );
  assert(clickIntent);
  const voiceGame = structuredClone(game);
  assert(tower.transmit(voiceGame, crossing).text);
  assert(tower.execute(game, p.id, clickIntent).text);
  assert.deepEqual(voiceGame, game);
  assert.equal(p.controller, 'tower');
  assert.equal(p.phase, 'crossing');
  assert(!tower.currentReport(game, call));
  assert(tower.occupied(game, runway));
  stepToPhase(game, p.id, 'vacated');
  assert.equal(p.controller, 'tower');
  assert(tower.command(game, p.id, 'handoffGround').text);
  assert.equal(p.controller, 'ground');
  assert(!tower.occupied(game, runway));
  assert.equal(game.score, 0);
  stepToPhase(game, p.id, 'parked');
  const stand = sfo.ground.stands[p.arrivalStand];
  const [x, z] = sfo.ground.segments[stand.pushback][0];
  assert.equal(p.controller, 'ramp');
  assert(Math.hypot(x - p.x, z - p.z) < 0.1);
  assert.equal(game.moved, 1);
  assert.equal(game.score, 100);
  tower.step(game, 0.05);
  assert.equal(game.score, 100);
  assert.deepEqual(
    game.events
      .filter((e) => ['ground', 'cross'].includes(e.radio))
      .map((e) => e.radio),
    ['ground', 'cross', 'ground'],
  );
}

{
  const game = sfoFresh('sfoPacific');
  const tower = session(game.mode);
  const lead = game.planes['SINGAPORE 32'];
  const followerId = 'UNITED 876';
  while (!game.finished && game.planes[followerId]?.phase !== 'holdingCross') {
    for (const p of Object.values(game.planes)) {
      if (p.arrival && p.phase === 'final' && !p.clear)
        assert(tower.command(game, p.id, 'land').text);
      if (p.phase === 'vacated')
        assert(tower.command(game, p.id, 'handoffGround').text);
    }
    tower.step(game, 0.05);
  }
  const follower = game.planes[followerId];
  assert.equal(lead.exitName, 'T');
  assert.equal(follower.exitName, 'D');
  assert.equal(follower.phase, 'holdingCross');
  const hold = [follower.x, follower.z];
  assert.equal(lead.crossingRequest, '28L');
  assert(
    tower.transmit(game, 'Singapore 32 cross runway 28L then contact ground')
      .text,
  );
  stepToPhase(game, lead.id, 'taxi');
  tower.step(game, 0.05);
  assert.equal(follower.crossingRequest, undefined);
  assert(!tower.available(follower).includes('cross'));
  assert.deepEqual([follower.x, follower.z], hold);
  while (!follower.crossingRequest && !game.finished) tower.step(game, 0.05);
  assert.equal<string>(lead.phase, 'taxi');
  assert.equal(follower.crossingRequest, '28L');
  assert(
    tower.transmit(game, 'United 876 cross runway 28L then contact ground')
      .text,
  );
  stepToPhase(game, follower.id, 'parked');
  if (lead.phase !== 'parked') stepToPhase(game, lead.id, 'parked');
  assert.equal(game.moved, 2);
  assert.equal(game.conflicts, 0);
}

function simulateSfoCrossing(utterance, then) {
  const game = sfoFresh('sfoPacific'),
    id = 'SINGAPORE 32';
  sfoActivate(game);
  assert.deepEqual(sfoParse(utterance, game.planes), {
    id,
    actions: [
      { action: 'cross', runway: '28L' },
      ...(then ? [{ action: 'handoffGround' }] : []),
    ],
  });
  const tx = (line) => voice(line, game);
  assert(tx(utterance).error, 'cannot cross while still on final');
  assert(tx('Singapore 32 runway 28R cleared to land').text);
  for (let i = 0; i < 3000 && game.planes[id].phase !== 'holdingCross'; i++)
    sfoStep(game, 0.05);
  const p = game.planes[id];
  assert.equal<string>(p.phase, 'holdingCross');
  const click = controllerTransmission(p, 'cross', session(game.mode).mission);
  assert.equal(click.cue.rwy, '28L');
  assert.match(click.text, /cross runway two eight left/);
  assert.equal(authorizeCue(click.cue).text, click.text);
  assert(
    game.events.some(
      (e) => e.id === id && e.text === 'Holding short of runway 28L.',
    ),
  );
  assert(tx('Singapore 32 cross runway 28R contact ground').error);
  assert(
    tx('Singapore 32 cross runway 28L contact ground one two four point seven')
      .error,
  );
  assert(tx('Singapore 32 cross runway 28L cleared for takeoff').error);
  assert(tx('Singapore 32 cross runway 28L then frequency change').error);
  assert.equal<string>(p.phase, 'holdingCross');
  assert(!p.groundHandoff);
  assert(tx(utterance).text);
  const readback = game.events.at(-1);
  assert.match(
    readback.text,
    then
      ? /^Cross two eight left and over to ground, Singapore thirty two\.$/
      : /^Crossing two eight left, Singapore thirty two\.$/,
  );
  assert.equal(readback.radio, then ? 'crossGround' : 'cross');
  assert(
    authorizeCue({
      scenario: practice.id,
      id,
      radio: readback.radio,
      rwy: readback.rwy,
    }),
  );
  if (then) {
    assert(
      !authorizeCue({
        scenario: practice.id,
        id,
        radio: 'crossGround',
        rwy: '28R',
      }),
    );
    assert(
      !authorizeCue({
        scenario: practice.id,
        id: 'UNITED 234',
        radio: 'crossGround',
        rwy: '28L',
      }),
    );
  }
  assert(
    authorizeCue({ scenario: practice.id, id, radio: 'cross', rwy: '28L' }),
  );
  assert(
    !authorizeCue({ scenario: practice.id, id, radio: 'cross', rwy: '28R' }),
  );
  assert(sfoOccupied(game, '28L'));
  assert(!sfoOccupied(game, '28R'));
  assert(!p.groundHandoff);
  assert(
    flightBoard(game).arrival.includes(p),
    'retain strip while crossing, prior to actual ground handoff',
  );
  assert(sfoCommand(game, id, 'handoffGround').error);
  const {
    start: [x, z],
    end: [ex, ez],
  } = sfo.pavements['28L'];
  const distance = () =>
    ((p.z - z) * (ex - x) - (p.x - x) * (ez - z)) / Math.hypot(ex - x, ez - z);
  assert(
    distance() <= -57.98 && distance() > -59,
    'must actually stop at the protected crossing line',
  );
  let sawRunway = false;
  for (let i = 0; i < 1400 && p.phase === 'crossing'; i++) {
    const old = [p.x, p.z];
    sfoStep(game, 0.05);
    assert(
      Math.hypot(p.x - old[0], p.z - old[1]) < 1,
      'crossing must not teleport',
    );
    if (Math.abs(distance()) < 29) {
      sawRunway = true;
      assert(!p.groundHandoff);
      assert(sfoOccupied(game, '28L'));
    }
  }
  assert(sawRunway);
  assert(distance() > 58);
  assert(!p.crossingRunway);
  const clearIndex = game.events.findIndex(
    (e) => e.id === id && e.text === 'Runway 28L crossed and clear.',
  );
  assert(clearIndex > -1);
  if (then) {
    assert(p.groundHandoff);
    assert(
      !flightBoard(game).arrival.includes(p),
      'hide strip after ground handoff, before parking',
    );
    assert.equal(game.planes[id], p, 'ground taxi remains in the simulation');
    assert.equal(
      game.events.filter((e) => e.id === id && e.radio === 'crossGround')
        .length,
      1,
    );
    assert(
      !game.events.some((e) => e.id === id && e.radio === 'ground'),
      'do not retransmit the acknowledged handoff',
    );
  } else {
    assert(!p.groundHandoff);
    assert.equal(p.phase, 'vacated');
    assert(tx('Singapore 32 contact ground').text);
  }
}
simulateSfoCrossing('Singapore 32 cross runway 28L contact ground', true);
simulateSfoCrossing('Singapore three two cross runway two eight left', false);
console.log(
  'PASS: Crossing alone and in an ordered clearance, continuous taxi, and a handoff only beyond the runway.',
);

simulateSfoCrossing(
  'Singapore 32 cross 28L and go over to ground point eight',
  true,
);
simulateSfoCrossing(
  'Singapore 32 cross two eight left, then switch to ground .8',
  true,
);
const planTest = sfoFresh('sfoPacific'),
  target = 'SINGAPORE 32',
  arrival = planTest.planes[target];
assert.deepEqual(
  sfoParse(
    'Singapore 32 exit at Delta, hold short runway 28L',
    planTest.planes,
  ),
  {
    id: target,
    actions: [
      { action: 'exit', exit: 'D' },
      { action: 'hold', runway: '28L' },
    ],
  },
);
assert.deepEqual(
  sfoParse(
    'United 234 cross runway zero one left hold short 01R',
    planTest.planes,
  ),
  {
    id: 'UNITED 234',
    actions: [
      { action: 'cross', runway: '01L' },
      { action: 'hold', runway: '01R' },
    ],
  },
);
assert.deepEqual(
  sfoParse('Singapore 32 cross 28L cross 28R', planTest.planes),
  {
    id: target,
    actions: [
      { action: 'cross', runway: '28L' },
      { action: 'cross', runway: '28R' },
    ],
  },
);
assert(voice('Singapore 32 runway 28R cleared to land', planTest).text);
while (arrival.phase === 'final') sfoStep(planTest, 0.05);
assert.equal(arrival.phase, 'rolling');
const before = structuredClone(arrival);
assert.match(
  voice('Singapore 32 exit at Charlie hold short 28L', planTest).error,
  /not modeled/,
);
assert.deepEqual(arrival, before);
const holdTime = planTest.t;
assert.equal(
  voice('Singapore 32 exit at Delta, hold short 28L', planTest).text,
  'Delta, hold short two eight left, Singapore thirty two.',
);
while (!['holdingCross', 'runwaystop'].includes(arrival.phase))
  sfoStep(planTest, 0.05);
assert.equal(arrival.phase, 'holdingCross');
assert.equal(arrival.exitName, 'D');
assert(!arrival.groundHandoff);
assert(!sfoOccupied(planTest, '28L'));
assert.equal(
  planTest.events.filter((e) => e.id === target && e.radio && e.t >= holdTime)
    .length,
  1,
);
assert(
  !planTest.events.some(
    (e) => e.id === target && e.text === 'Holding short of runway 28L.',
  ),
);
const atHold = structuredClone(arrival);
for (const line of [
  'Singapore 32 cross 28L cross 28R',
  'Singapore 32 cross 28L except when clear',
  'Singapore 32 cross 28L contact ground United 234',
  'Singapore 32 hold short 28L cross 28L',
  'Singapore 32 cross 28 contact ground',
  'Singapore 32 cross 28L and maybe come over to ground',
]) {
  assert(voice(line, planTest).error, line);
  assert.deepEqual(arrival, atHold, line);
}
assert(!arrival.surfacePlan);
assert(voice('Singapore 32 cross runway 28L, contact ground', planTest).text);
stepToPhase(planTest, arrival.id, 'parked');
assert.equal(arrival.phase, 'parked');
assert.equal(arrival.crossedRunway, '28L');
console.log(
  'PASS: composable action lists, modeled hold, alternate phraseology, and transactional rejection of unavailable routes.',
);

const morn = flightBoard(sfoFresh('sfoPacific'));
assert.deepEqual(
  morn.arrival.map((x) => [x.id, x.scheduledLocal]),
  [
    ['SINGAPORE 32', '07:50'],
    ['UNITED 876', '11:15'],
  ],
);
assert.deepEqual(
  morn.departure.map((x) => [x.id, x.scheduledLocal]),
  [
    ['UNITED 234', '10:30'],
    ['JETBLUE 2634', '10:30'],
  ],
);
assert(!morn.arrival[1].phase, 'scheduled arrivals appear before checking in');
assert.equal(flightBoard(sfoFresh(practice.id)).arrival.length, 2);
for (const b of [morn]) {
  const ids = [...b.arrival, ...b.departure].map((x) => x.id);
  for (const a of ids)
    for (const d of ids)
      if (a !== d && a.split(' ')[0] === d.split(' ')[0])
        assert.notEqual(
          Math.abs(Number(a.split(' ')[1]) - Number(d.split(' ')[1])),
          1,
        );
}
console.log(
  'PASS: dated timetable groups, queued strips, sorted local times, and separate ground traffic.',
);

const depSeq = sfoFresh('sfoPacific'),
  front = depSeq.planes['UNITED 234'];
const tower = session(depSeq.mode);
sfoActivate(depSeq);
assert.equal(front.phase, 'gate');
assert.equal(front.controller, 'ramp');
assert.deepEqual(tower.available(front), []);
assert(!sfoOccupied(depSeq, '28L'));
assert(!depSeq.events.some((e) => e.id === front.id));
const [gateX, gateZ] = [front.x, front.z];
stepToPhase(depSeq, front.id, 'pushing');
sfoStep(depSeq, 0.05);
assert(
  (front.x - gateX) * Math.cos(front.heading) +
    (front.z - gateZ) * Math.sin(front.heading) <
    0,
  'pushback moves the aircraft backwards',
);
stepToPhase(depSeq, 'JETBLUE 2634', 'gate');
const back = depSeq.planes['JETBLUE 2634'];
assert.equal(back.controller, 'ramp');
for (const [runway, holdRunway] of [
  ['01L', '01R'],
  ['01R', '28L'],
]) {
  stepToPhase(depSeq, back.id, 'holdingCross');
  assert.equal(back.holdShortRunway, runway);
  assert.equal(back.crossingRequest, runway);
  assert.equal(back.controller, 'ground');
  const position = [back.x, back.z];
  const end = depSeq.t + 5;
  while (depSeq.t < end) sfoStep(depSeq, 0.05);
  assert.deepEqual([back.x, back.z], position);
  assert.equal(back.phase, 'holdingCross');
  assert(!sfoOccupied(depSeq, runway));
  assert(sfoCommand(depSeq, back.id, 'cross', '28L').error);
  assert(
    voice(
      `JetBlue 2634 cross runway ${runway} and hold short ${runway}`,
      depSeq,
    ).error,
  );
  const beforeClearance = depSeq.events.length;
  assert(
    voice(
      `JetBlue 2634 cross runway ${runway} and hold short ${holdRunway}`,
      depSeq,
    ).text,
  );
  const readback = depSeq.events.at(-1);
  assert.equal(depSeq.events.length, beforeClearance + 1);
  assert.equal(readback.radio, 'crossHold');
  assert.equal(readback.rwy, runway);
  assert.equal(readback.holdRunway, holdRunway);
  assert.match(readback.text, /Cross .+, hold short .+, JetBlue/);
  const cue = {
    scenario: depSeq.mode,
    id: back.id,
    radio: readback.radio,
    rwy: runway,
    holdRunway,
  };
  assert(authorizeCue(cue));
  assert(!authorizeCue({ ...cue, holdRunway: runway }));
  assert(!authorizeCue({ ...cue, holdRunway: undefined }));
  assert(sfoOccupied(depSeq, runway));
  assert.equal(back.controller, 'ground');
  stepToPhase(depSeq, back.id, 'taxiIn');
  assert.equal(back.controller, 'ground');
  if (holdRunway !== back.rwy) {
    stepToPhase(depSeq, back.id, 'holdingCross');
    assert(
      !depSeq.events
        .slice(beforeClearance + 1)
        .some((e) => e.id === back.id && e.radio),
    );
    assert.equal(back.groundSpeed, 0);
  }
}
stepToPhase(depSeq, front.id, 'holding');
assert.equal(front.controller, 'tower');
assert.equal(front.groundSpeed, 0);
const distance = () => Math.hypot(front.x - back.x, front.z - back.z);
while (distance() > 80.1 && !depSeq.finished) sfoStep(depSeq, 0.05);
assert(
  !depSeq.finished,
  `departure queue should approach the 80 m hold, got ${distance()} m`,
);
assert(distance() >= 79.99, 'the trailing jet leaves space at the hold');
assert.equal(back.phase, 'taxiIn');
assert.deepEqual(
  depSeq.events
    .filter((e) => e.radio === 'departureCheckIn' && e.rwy === '28L')
    .map((e) => e.id),
  [],
);
assert.equal(back.controller, 'ground');
assert(sfoCommand(depSeq, front.id, 'lineup').text);
stepToPhase(depSeq, front.id, 'lined');
assert.equal(back.phase, 'taxiIn');
assert(sfoCommand(depSeq, front.id, 'takeoff').text);
stepToPhase(depSeq, back.id, 'holding');
assert.equal(back.controller, 'tower');
assert.deepEqual(
  depSeq.events
    .filter((e) => e.radio === 'departureCheckIn' && e.rwy === '28L')
    .map((e) => e.id),
  [],
);
stepToPhase(depSeq, front.id, 'airborne');
assert(sfoCommand(depSeq, back.id, 'lineup').text);
stepToPhase(depSeq, back.id, 'lined');
assert.equal(back.spd, 0);
assert.equal(depSeq.conflicts, 0);
console.log(
  'PASS: Cross-and-hold clearances get one readback and no repeat call at the next hold.',
);

const correction = sfoFresh('sfoPacific');
const singapore = 'SINGAPORE 32',
  united = 'UNITED 234';
assert.deepEqual(
  sfoParse(
    'Singapore 32 cross runway 28R, correction, cross runway 28L contact ground',
    correction.planes,
  ),
  {
    id: singapore,
    actions: [{ action: 'cross', runway: '28L' }, { action: 'handoffGround' }],
  },
);
assert.deepEqual(
  sfoParse(
    'Singapore 32 runway 28 right cleared to land, correction, United 234 runway 28 left line up and wait',
    correction.planes,
  ),
  { id: united, action: 'lineup', runway: '28L' },
);
assert.deepEqual(
  sfoParse(
    'Singapore 32 go around, correction, continue approach',
    correction.planes,
  ),
  { id: singapore, action: 'continue' },
);
assert.deepEqual(
  sfoParse(
    'Singapore 32 go around, make that continue approach',
    correction.planes,
  ),
  { id: singapore, action: 'continue' },
);
assert(sfoParse('Singapore 32 go around, correction', correction.planes).error);
assert(
  sfoParse(
    'Singapore 32 go around, correction, United 235 runway 28L line up and wait',
    correction.planes,
  ).error,
);
assert(
  sfoParse(
    'Singapore 32 go around, correction, no clearance',
    correction.planes,
  ).error,
);
const correctedCall = voice(
  'Singapore 32 go around, correction, runway 28R cleared to land',
  correction,
);
assert(correctedCall.text);
assert.equal(correction.planes[singapore].phase, 'final');
assert.equal(correction.planes[singapore].clear, 'land');
assert(!correction.events.some((e) => e.radio === 'goAround'));
console.log(
  'PASS: spoken corrections replace the pending instruction and can address a different explicit callsign.',
);

const namedTower = sfoFresh('sfoPacific'),
  exactCall =
    'Singapore three-two, San Francisco tower, runway two-eight right, cleared to land.';
assert.deepEqual(sfoParse(exactCall, namedTower.planes), {
  id: 'SINGAPORE 32',
  action: 'land',
  runway: '28R',
});
assert.match(
  voice(exactCall, namedTower).text,
  /two eight right, cleared to land/i,
);
assert.equal(namedTower.planes['SINGAPORE 32'].clear, 'land');
for (const wording of [
  'San Francisco Tower, Singapore three–two, runway two‑eight right, cleared to land.',
  'Singapore three two SFO Tower runway two eight right cleared to land',
  'Tower, Singapore 32, runway two eight right, cleared to land.',
  'San Francisco Tower, Singapore three-two, go around, correction, runway two-eight right cleared to land.',
])
  assert.deepEqual(
    sfoParse(wording, namedTower.planes),
    { id: 'SINGAPORE 32', action: 'land', runway: '28R' },
    wording,
  );
assert.deepEqual(
  sfoParse(
    'Singapore three-two, San Francisco Tower, cross runway two-eight left, contact ground.',
    namedTower.planes,
  ),
  {
    id: 'SINGAPORE 32',
    actions: [{ action: 'cross', runway: '28L' }, { action: 'handoffGround' }],
  },
);
for (const bad of [
  'Singapore three-two, San Francisco Tower, runway two-eight left, cleared to land.',
  'Singapore three-two, San Francisco Tower, United 234, runway two-eight right, cleared to land.',
  'San Francisco Tower, runway two-eight right, cleared to land.',
  'Singapore three-two cross runway two-eight left, contact San Francisco tower.',
])
  assert(sfoParse(bad, namedTower.planes).error, bad);
console.log(
  'PASS: exact reported transmission with station address and hyphenated numerals, guarded by runway and callsign checks.',
);

const repeat = sfoFresh('sfoPacific'),
  exactRepeat =
    'Singapore three two runway two eight left hold short runway two eight left.';
const idRepeat = 'SINGAPORE 32';
assert.deepEqual(sfoParse(exactRepeat, repeat.planes), {
  id: idRepeat,
  actions: [{ action: 'hold', runway: '28L' }],
});
assert.equal(
  sfoParse('Singapore 32 runway 28L hold short runway 28R', repeat.planes)
    .error,
  'Say again which runway: 28L or 28R.',
);
assert.equal(
  sfoParse('Singapore 32 runway 28L cross runway 28R', repeat.planes).error,
  'Say again which runway: 28L or 28R.',
);
assert.deepEqual(
  sfoParse(
    'Singapore three-two, San Francisco Tower, runway two-eight left, hold short.',
    repeat.planes,
  ),
  { id: idRepeat, actions: [{ action: 'hold', runway: '28L' }] },
);
assert.deepEqual(
  sfoParse('Singapore 32 runway 28L cross, contact ground', repeat.planes),
  {
    id: idRepeat,
    actions: [{ action: 'cross', runway: '28L' }, { action: 'handoffGround' }],
  },
);
assert(
  sfoParse('Singapore 32 runway 28L hold short runway 29', repeat.planes).error,
);
assert(
  voice(exactRepeat, repeat).error,
  'readable, but cannot hold short while on final',
);
assert(voice('Singapore 32 runway 28R cleared to land', repeat).text);
const hp = repeat.planes[idRepeat];
for (let i = 0; i < 3000 && hp.phase !== 'holdingCross'; i++)
  sfoStep(repeat, 0.05);
assert.equal(hp.phase, 'holdingCross');
assert.match(voice(exactRepeat, repeat).text, /holding short two eight left/i);
assert.equal(hp.phase, 'holdingCross');
assert(!hp.groundHandoff);
assert.equal(repeat.events.at(-1).radio, 'hold');
console.log(
  'PASS: runway-first repetitions and shorthand resolve to one hold, conflicting references still cannot move aircraft.',
);
const namedDeparture = sfoFresh('sfoPacific'),
  U234 = 'UNITED 234';
const norcal = 'United two thirty four contact Norcal departure';
assert.deepEqual(sfoParse(norcal, namedDeparture.planes), {
  id: U234,
  action: 'handoff',
});
assert.deepEqual(
  sfoParse('United 234 switch to Nor-Cal Departure', namedDeparture.planes),
  { id: U234, action: 'handoff' },
);
assert(
  sfoParse('United 234 do not contact NorCal Departure', namedDeparture.planes)
    .error,
);
assert(
  sfoParse('United 234 contact Oakland Departure', namedDeparture.planes).error,
);
assert(
  voice(norcal, namedDeparture).error,
  'handoff is not valid while on the ground',
);
stepToPhase(namedDeparture, U234, 'holding');
assert(voice('United 234 runway 28L cleared for takeoff', namedDeparture).text);
for (
  let i = 0;
  i < 1800 && namedDeparture.planes[U234].phase !== 'airborne';
  i++
)
  sfoStep(namedDeparture, 0.05);
assert.equal(namedDeparture.planes[U234].phase, 'airborne');
assert(flightBoard(namedDeparture).departure.some((p) => p.id === U234));
assert.match(
  voice(norcal, namedDeparture).text,
  /^(?:switch|over) to departure, United two thirty four/i,
);
assert.equal(namedDeparture.planes[U234].phase, 'departed');
assert(!flightBoard(namedDeparture).departure.some((p) => p.id === U234));
assert(
  flightBoard(namedDeparture).departure.some((p) => p.id === 'JETBLUE 2634'),
);
const initialBoard = sfoFresh(practice.id);
const [initialArrival] = flightBoard(initialBoard).arrival,
  [initialDep] = flightBoard(initialBoard).departure;
initialArrival.groundHandoff = true;
initialDep.phase = 'departed';
assert(!flightBoard(initialBoard).arrival.includes(initialArrival));
assert(!flightBoard(initialBoard).departure.includes(initialDep));
console.log(
  'PASS: named NorCal departure handoff executes after takeoff and strips drop at both types of handoff.',
);

// Isolate same-runway decisions using recorded aircraft with compressed test timing.
const recordedScope = 'sfoSchedule@1020+60';
const recordedSchedule = sfoFresh(recordedScope).schedule;
const recordedId = (callsign: string) =>
  recordedSchedule.find((row) => row.callsign === callsign).id;
const departureId = recordedId('UAL 1509'),
  firstArrival = recordedId('UAL 1243'),
  secondArrival = recordedId('SKW 4632');
function sameRunway() {
  const game = sfoFresh(recordedScope);
  game.queue = [[departureId, '28L', 0]];
  while (game.t < 600 && game.planes[departureId]?.phase !== 'holding') {
    const runway = game.planes[departureId]?.holdShortRunway;
    if (runway) assert(sfoCommand(game, departureId, 'cross', runway).text);
    sfoStep(game, 0.05);
  }
  assert.equal(game.planes[departureId].phase, 'holding');
  game.t = 0;
  game.queue = [
    [firstArrival, '28L', 0],
    [secondArrival, '28L', 1],
  ];
  while (game.t < 1) sfoStep(game, 0.05);
  game.planes[firstArrival].motion.x -= 12038 - 3900;
  game.planes[secondArrival].motion.x -=
    12038 - 3900 - game.planes[secondArrival].motion.perf.approach * 64;
  return game;
}
const rollout = sameRunway();
assert(sfoCommand(rollout, firstArrival, 'land').text);
while (rollout.t < 75) sfoStep(rollout, 0.05);
assert.equal(rollout.planes[firstArrival].phase, 'rolling');
assert.equal(rollout.planes[secondArrival].phase, 'final');
assert.match(
  voice(
    'United one five zero nine runway two eight left line up and wait',
    rollout,
  ).text,
  /line up and wait/i,
);
assert.equal(rollout.planes[departureId].phase, 'turning');
stepToPhase(rollout, departureId, 'lined');
assert.equal(rollout.conflicts, 0, 'the arrival has passed the lineup point');
assert(!rollout.activeConflict);

const overlap = sameRunway();
const overlapLead = overlap.planes[firstArrival];
const overlapDeparture = overlap.planes[departureId];
overlapLead.phase = 'rolling';
overlapDeparture.phase = 'lined';
Object.assign(overlapLead.motion, { x: 2900, y: 0, z: 0, spd: 70 });
Object.assign(overlapDeparture.motion, { x: 2300, y: 0, z: 0 });
sfoStep(overlap, 0.05);
assert.equal(overlap.conflicts, 1);
assert(overlap.activeConflict);
assert(!overlap.separationFailure);
assert.match(overlap.events.at(-1).text, /Runway 28L conflict/);
sfoStep(overlap, 0.05);
assert.equal(overlap.conflicts, 1, 'a continuing overlap counts once');

const risk = sameRunway();
risk.planes[firstArrival].phase = 'departed';
const dl = risk.planes[secondArrival];
assert(sfoCommand(risk, secondArrival, 'land').text);
while (dl.motion.y > 84) sfoStep(risk, 0.05);
assert(
  sfoCommand(risk, departureId, 'lineup').text,
  'bad short-final lineup is accepted as a player decision',
);
assert(sfoCommand(risk, secondArrival, 'around').text);
assert.equal(dl.phase, 'goaround');
assert.equal(risk.conflicts, 0);
assert(!risk.finished);
while (dl.motion.y < 17) sfoStep(risk, 0.05);
assert.match(
  voice('SkyWest four six three two contact departure.', risk).text,
  /^(?:switch|over) to departure, SkyWest forty six thirty two/i,
);
assert.equal(dl.phase, 'departed');
assert(dl.missedApproach);
assert(!flightBoard(risk).arrival.includes(dl));
assert(
  authorizeCue({
    scenario: recordedScope,
    id: secondArrival,
    radio: 'missedDeparture',
    rwy: '28L',
    cause: 'missed-approach',
  }),
);
assert(
  !authorizeCue({
    scenario: recordedScope,
    id: secondArrival,
    radio: 'missedDeparture',
    rwy: '28L',
  }),
);
const alt = dl.y;
sfoStep(risk, 0.05);
assert(dl.y > alt, 'visual aircraft continues on climb after manual handoff');

const impact = sameRunway();
const first = impact.planes[firstArrival],
  other = impact.planes[departureId];
first.phase = 'runwaystop';
other.phase = 'holding';
Object.assign(first.motion, { x: 1000, y: 0, z: 200 });
Object.assign(other.motion, { x: 1046, y: 0, z: 200 });
sfoStep(impact, 0.05);
assert(!impact.finished, '45 m threshold also applies off the runway');
other.motion.x = 1044;
sfoStep(impact, 0.05);
assert(impact.finished);
assert(Math.abs(impact.separationFailure.distance - 44) < 1e-7);
assert.equal(impact.score, 0);
assert.match(impact.events.at(-1).text, /within 44 m.*Shift failed/i);
console.log(
  'PASS: Lineup behind a rollout, conflicting paths, manual go-around and handoff, and a failed shift under 45 m.',
);

assert.throws(() => sfoFresh('sfoBay'), /Unknown scenario/);
