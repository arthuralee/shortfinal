import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  airport,
  scenario,
  valleyExpansion,
} from '../../certification/fixtures/valley.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import type { Shift, ShiftEvent } from '../../simulation/types.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

type Tower = ReturnType<typeof createTower>;

function advanceUntil(advance: () => void, reached: () => boolean) {
  for (let i = 0; i < 6000 && !reached(); i++) advance();
  assert.ok(reached(), 'Aircraft did not reach its expected position');
}

function authorizedReply(
  tower: Tower,
  state: Pick<Shift, 'mode'>,
  reply?: ShiftEvent,
) {
  assert.ok(reply);
  const cue = authorizeCue(
    readbackCue(state.mode, reply),
    new Map([[state.mode, tower.mission]]),
  );
  assert.equal(cue?.text.replaceAll(',', ''), reply.text.replaceAll(',', ''));
  return reply;
}

test('immediate takeoff waits for readback, can be revised, and shortens thrust delay at Valley', () => {
  const tower = createTower(
    scenario(airport(), [
      {
        id: 'VAL 42',
        callsign: 'UAL 42',
        rwy: '27',
        due: 0,
        type: 'AT72',
        color: '#fff',
      },
    ]),
  );
  const immediate = 'United 42 runway 27 cleared for immediate takeoff';
  const withoutDelay = 'United 42 runway 27 cleared for takeoff, without delay';
  const normal = 'United 42 runway 27 cleared for takeoff';
  const simulate = (instruction: string, revise = false) => {
    const host = createShiftHost(tower, 'tower', () => true);
    const seat = host.connect('tower', 'controller');
    host.start();
    const state = host.view;
    const p = state.planes['VAL 42'];
    const advance = () => host.advance(0.05);
    advanceUntil(
      advance,
      () => p.phase === 'holding' && p.readyAt === undefined,
    );
    assert.ok(
      seat.send({ transcript: 'United 42 runway 27 line up and wait' }).text,
    );
    host.finishReadback(authorizedReply(tower, state, state.events.at(-1)));
    advanceUntil(advance, () => p.phase === 'lined');
    assert.ok(
      seat.send({ transcript: 'United 42 minimum delay on the runway' }).text,
    );
    const minimum = authorizedReply(tower, state, state.events.at(-1));
    host.finishReadback(minimum);
    advance();
    assert.equal(p.clear, 'lineup');
    assert.equal(p.phase, 'lined');
    assert.ok(seat.send({ transcript: instruction }).text);
    const prior = authorizedReply(tower, state, state.events.at(-1));
    assert.equal(prior.t, state.t);
    host.advance(0.5);
    assert.equal(p.phase, 'lined');
    const revision = seat.send({
      transcript: 'United 42 runway 09 cleared for immediate takeoff',
    });
    assert.ok(revision.error);
    let reply = prior;
    if (revise) {
      assert.ok(seat.send({ transcript: normal }).text);
      reply = authorizedReply(tower, state, state.events.at(-1));
      host.finishReadback(prior);
      advance();
      assert.equal(p.phase, 'lined');
    }
    host.finishReadback(reply);
    advance();
    assert.equal(p.phase, 'rolling');
    const rollAt = state.t;
    advanceUntil(advance, () => p.spd > 0);
    const started = state.t - rollAt;
    assert.deepEqual(replayShift(tower, state.recording).planes, state.planes);
    assert.equal(
      state.events.filter(({ radio }) => radio === 'immediateTakeoff').length,
      instruction === normal ? 0 : 1,
    );
    return started;
  };
  const normalDelay = simulate(normal);
  const immediateDelay = simulate(immediate);
  assert.ok(immediateDelay < normalDelay);
  assert.equal(simulate(withoutDelay), immediateDelay);
  assert.equal(simulate(withoutDelay, true), normalDelay);
});

test('SFO speed-up advances final above 500 feet and preserves landing clearance and touchdown speed', () => {
  const tower = session('sfoPacific');
  const id = 'SINGAPORE 32';
  const run = (expedite: boolean) => {
    const state = tower.fresh();
    const p = state.planes[id];
    const clear = 'Singapore 32 runway 28 right cleared to land';
    assert.ok(
      tower.transmit(state, clear + (expedite ? ' keep your speed up' : ''))
        .text,
    );
    authorizedReply(tower, state, state.events.at(-1));
    const advance = () => tower.step(state, 0.05);
    advanceUntil(advance, () => p.y < 152);
    assert.equal(p.clear, 'land');
    assert.ok(tower.transmit(state, 'Singapore 32 keep your speed up').error);
    advanceUntil(advance, () => p.phase === 'rolling');
    assert.equal(p.spd, p.motion.perf.approach);
    assert.deepEqual(replayShift(tower, state.recording).planes, state.planes);
    return state.t;
  };
  assert.ok(run(true) < run(false));
});

test('expedited vacating and crossing at Valley keep runway limits and read back each clause once', () => {
  const tower = createTower(valleyExpansion);
  const run = (expedite: boolean) => {
    const state = tower.fresh();
    const p = state.planes['valley-arrival'];
    const advance = () => tower.step(state, 0.05);
    assert.ok(
      tower.transmit(state, 'United 55 runway 27 cleared to land').text,
    );
    advanceUntil(advance, () => p.phase === 'rolling');
    assert.ok(
      tower.transmit(
        state,
        'United 55 exit at Z7' +
          (expedite ? ' expedite vacating the runway' : ''),
      ).text,
    );
    authorizedReply(tower, state, state.events.at(-1));
    advanceUntil(advance, () => p.phase === 'holdingCross');
    const vacatedAt = state.events.find(({ text }) =>
      text.includes('27 vacated'),
    )!.t!;
    const hold = [p.x, p.z];
    assert.ok(
      tower.transmit(state, 'United 55 expedite crossing runway 26').error,
    );
    assert.equal(p.phase, 'holdingCross');
    assert.deepEqual([p.x, p.z], hold);
    assert.ok(
      tower.transmit(
        state,
        'United 55 cross runway 26' +
          (expedite ? ' expedite crossing' : '') +
          ' then hold short runway 25',
      ).text,
    );
    const crossing = authorizedReply(tower, state, state.events.at(-1));
    assert.match(crossing.text, /hold short two five/);
    assert.equal(crossing.text.includes('expediting'), expedite);
    const started = state.t;
    advanceUntil(advance, () => p.phase === 'holdingCross');
    assert.equal(p.nextCrossingRunway, '25');
    assert.equal(tower.occupied(state, '25'), false);
    assert.ok(!p.expediteCrossing && !p.expediteVacating);
    assert.equal(
      state.events.filter(({ text }) => text === crossing.text).length,
      1,
    );
    assert.deepEqual(replayShift(tower, state.recording).planes, state.planes);
    return { vacatedAt, crossing: state.t - started };
  };
  const normal = run(false);
  const expedited = run(true);
  assert.ok(expedited.vacatedAt < normal.vacatedAt);
  assert.ok(expedited.crossing < normal.crossing);
});

test('Combined Ground may expedite an inactive crossing while Tower cannot clear it', () => {
  const tower = createTower(valleyExpansion);
  const host = createShiftHost(tower, 'combined');
  const local = host.connect('tower', 'local');
  const ground = host.connect('ground', 'ground');
  host.start();
  const state = host.view;
  const p = state.planes['valley-arrival'];
  assert.ok(
    local.send({ transcript: 'United 55 runway 27 cleared to land' }).text,
  );
  advanceUntil(
    () => host.advance(0.05),
    () => p.phase === 'vacated',
  );
  assert.ok(local.send({ transcript: 'United 55 contact ground' }).text);
  advanceUntil(
    () => host.advance(0.05),
    () => p.groundRequest === 'crossing',
  );
  assert.ok(
    ground.send({ transcript: 'United 55 expedite crossing runway 26' }).error,
  );
  assert.equal(p.phase, 'holdingCross');
  const clearance =
    'United 55, good day Valley Ground, crossway two six expedite';
  assert.ok(local.send({ transcript: clearance }).error);
  assert.equal(host.preview(clearance)?.radio, 'groundCrossInactiveExpedite');
  const full = 'cross runway 26 expedite';
  const conversational = clearance.replace(
    'crossway',
    'we need you to crossway',
  );
  for (const proposal of ['cross runway 26', 'cross runway 25 expedite']) {
    const offer = ground.send({
      transcript: conversational,
    }).resolveInstruction;
    assert(offer);
    assert(offer(proposal).error);
    assert.equal(p.phase, 'holdingCross');
  }
  assert.ok(
    ground.send({ transcript: conversational + ' then cross runway 25' }).error,
  );
  const offer = ground.send({ transcript: conversational }).resolveInstruction;
  assert(offer);
  assert.ok(offer(full).text);
  const reply = authorizedReply(tower, state, state.events.at(-1));
  assert.equal(reply.frequency, 'ground');
  assert.match(reply.text, /expediting/i);
  assert.equal(p.crossingRunway, '26');
  assert.equal(p.expediteCrossing, true);
  advanceUntil(
    () => host.advance(0.05),
    () => p.groundRequest === 'crossing',
  );
  assert.equal(p.nextCrossingRunway, '25');
  assert.equal(p.expediteCrossing, undefined);
  assert.deepEqual(replayShift(tower, state.recording).planes, state.planes);
});

test('Ground keep speed up shortens taxi without moving through an active runway hold at SFO', () => {
  const tower = session('sfoSchedule@630+1');
  const run = (expedite: boolean) => {
    const host = createShiftHost(tower, 'combined');
    const ground = host.connect('ground', 'ground');
    host.start();
    const s = host.view;
    const p = Object.values(s.planes).find((f) => !f.arrival)!;
    const advance = () => host.advance(0.1);
    advanceUntil(advance, () => p.groundRequest === 'taxi');
    assert.ok(
      ground.send({
        id: p.id,
        intent: { action: 'taxi', destination: 'A F C' },
      }).text,
    );
    const started = s.t;
    if (expedite) {
      assert.ok(
        ground.send({ transcript: p.callsign + ' keep your speed up' }).text,
      );
      const reply = authorizedReply(tower, s, s.events.at(-1));
      assert.equal(reply.frequency, 'ground');
      assert.match(reply.text, /keeping our speed up/i);
    }
    advanceUntil(advance, () => p.groundRequest === 'crossing');
    assert.equal(p.holdShortRunway, '01L');
    assert.equal(p.groundSpeed, 0);
    assert.equal(p.keepTaxiSpeed, undefined);
    assert.equal(p.crossingRunway, undefined);
    return s.t - started;
  };
  assert.ok(run(true) < run(false));
});

test('a speed instruction accepted above 500 feet reports unable if its readback finishes below it', () => {
  const tower = session('sfoPacific');
  const host = createShiftHost(tower, 'tower', () => true);
  const seat = host.connect('tower', 'tower');
  host.start();
  const s = host.view;
  const p = s.planes['SINGAPORE 32'];
  const advance = () => host.advance(0.05);
  const land = seat.send({
    transcript: 'Singapore 32 runway 28 right cleared to land',
  });
  assert.ok(land.text);
  host.finishReadback(s.events.at(-1)!);
  advance();
  assert.equal(p.clear, 'land');
  advanceUntil(advance, () => p.y > 152.4 && p.y < 156);
  assert.ok(seat.send({ transcript: 'Singapore 32 keep your speed up' }).text);
  const reply = authorizedReply(tower, s, s.events.at(-1));
  assert.equal(reply.t, s.t);
  advanceUntil(advance, () => p.y < 152);
  assert.equal(p.keepApproachSpeed, undefined);
  host.finishReadback(reply);
  advance();
  assert.equal(p.keepApproachSpeed, undefined);
  assert.equal(p.clear, 'land');
  assert.equal(
    s.events.filter(({ radio }) => radio === 'keepSpeedUp').length,
    1,
  );
  assert.equal(s.events.at(-1)?.radio, 'unablePlan');
  const replay = replayShift(tower, s.recording);
  assert.deepEqual(replay.planes, s.planes);
  assert.ok(replay.events.some(({ radio }) => radio === 'unablePlan'));
});
