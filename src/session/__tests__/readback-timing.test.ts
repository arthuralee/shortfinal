import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost, type ShiftHost } from '../shift-host.ts';

const practice = session('sfoPacific');

function latest(host: ShiftHost) {
  const e = host.view.events.at(-1);
  assert.ok(e?.radio && e.kind === 'clearance');
  assert.equal(e.t, host.view.t);
  return e;
}

test('Ground taxi and Tower landing wait independently for their own readbacks, including in replay', () => {
  const host = createShiftHost(practice, 'combined', () => true);
  const ground = host.connect('ground', 'ground');
  const tower = host.connect('tower', 'tower');
  host.start();
  host.advance(36);
  const s = host.view;
  const departure = s.planes['UNITED 234'];
  const arrival = s.planes['SINGAPORE 32'];
  const start = departure.motion.x;
  const approach = arrival.motion.x;
  assert.equal(
    ground.send({
      transcript:
        'United two thirty four, taxi runway two eight left via Yankee Alpha Lima Foxtrot Foxtrot two',
    }).sequence,
    1,
  );
  const taxi = latest(host);
  assert.equal(
    tower.send({ id: arrival.id, intent: { action: 'land' } }).sequence,
    2,
  );
  const land = latest(host);
  host.advance(4);
  assert.ok(arrival.motion.x < approach);
  assert.equal(arrival.clear, null);
  assert.equal(departure.groundRequest, 'taxi');
  assert.equal(departure.motion.x, start);
  host.finishReadback(land);
  host.advance(1);
  assert.equal(arrival.clear, 'land');
  assert.equal(departure.taxiRoute, undefined);
  const beforeTaxi = host.tick;
  host.pause(true);
  host.finishReadback(taxi);
  host.advance(2);
  assert.equal(departure.taxiRoute, undefined);
  host.pause(false);
  host.advance(2);
  assert.equal(departure.taxiRoute, 'Y A L F F2');
  assert.notEqual(departure.motion.x, start);
  host.finishReadback(taxi);
  assert.equal(s.recording.commands[0].readbackTick, beforeTaxi);
  assert.equal(s.events.filter((e) => e.kind === 'clearance').length, 2);
  assert.equal(host.playerCommands, 2);
  const log = JSON.parse(JSON.stringify(s.recording));
  const replay = replayShift(practice, log, beforeTaxi);
  assert.equal(replay.planes[departure.id].taxiRoute, undefined);
  assert.equal(replay.planes[arrival.id].clear, 'land');
  assert.deepEqual(replayShift(practice, log).planes, s.planes);
});

test('a rejected revision preserves the pending instruction and an accepted one replaces it', () => {
  const host = createShiftHost(practice, 'tower', () => true);
  const tower = host.connect('tower', 'local');
  host.start();
  const id = 'SINGAPORE 32';
  const p = host.view.planes[id];
  const send = (action: string) => tower.send({ id, intent: { action } });
  assert.equal(send('land').sequence, 1);
  const first = latest(host);
  assert.equal(send('around').sequence, 2);
  const revised = latest(host);
  assert.ok(send('takeoff').error);
  host.finishReadback(first);
  host.finishReadback({ ...revised });
  host.advance(3);
  assert.equal(p.clear, null);
  assert.equal(p.phase, 'final');
  host.finishReadback(revised);
  host.advance(0.05);
  assert.equal(p.phase, 'goaround');
  assert.equal(host.playerCommands, 2);
  assert.deepEqual(
    replayShift(practice, host.view.recording).planes,
    host.view.planes,
  );
});

test('crossings, lineup, takeoff and transfer only start after the relevant pilot finishes', () => {
  const tower = session('sfoSchedule@819+30');
  const host = createShiftHost(tower, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  const say = (transcript: string) => seat.send({ transcript });
  host.start();
  host.advance(205);
  const united = say(
    'United niner zero one cross runway 01L then cross runway 01R',
  );
  assert.ok(united.id && united.sequence);
  const crossing = host.view.planes[united.id];
  const reply = latest(host);
  host.advance(3);
  assert.equal(crossing.holdShortRunway, '01L');
  assert.equal(crossing.surfacePlan, undefined);
  host.finishReadback(reply);
  host.advance(1);
  assert.equal(crossing.crossingRunway, '01L');
  host.advance(18);
  const american = say('American 2358 runway 01R line up and wait');
  assert.ok(american.id && american.sequence);
  const p = host.view.planes[american.id];
  const lineup = latest(host);
  host.advance(3);
  assert.equal(p.phase, 'holding');
  host.finishReadback(lineup);
  host.advance(10);
  assert.equal(crossing.crossingRunway, '01R');
  host.advance(25);
  assert.equal(p.phase, 'lined');
  assert.equal(crossing.crossingRunway, undefined);
  assert.equal(say('American 2358 runway 01R cleared for takeoff').sequence, 3);
  const takeoff = latest(host);
  host.advance(4);
  assert.equal(p.phase, 'lined');
  assert.equal(p.motion.spd, 0);
  host.finishReadback(takeoff);
  host.advance(1);
  assert.equal(p.motion.spd, 0);
  host.advance(3.1);
  assert.equal(p.phase, 'rolling');
  assert.ok(p.motion.spd > 0);
  host.advance(42);
  assert.equal(
    say('American twenty-three fifty eight contact NorCal.').sequence,
    4,
  );
  const contact = latest(host);
  const score = host.view.score;
  host.advance(3);
  assert.equal(p.controller, 'tower');
  assert.equal(host.view.score, score);
  const repeated = say('American 2358 contact departure');
  assert.ifError(repeated.error);
  assert.equal(repeated.sequence, undefined);
  assert.ok(host.currentReport(contact));
  assert.equal(host.playerCommands, 4);
  host.finishReadback(contact);
  host.advance(1);
  assert.equal(p.controller, 'departure');
  assert.equal(host.view.score, score + 100);
  assert.equal(
    host.view.events.filter((e) => e.kind === 'clearance').length,
    4,
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('a late readback cannot undo an automatic safety go-around', () => {
  const host = createShiftHost(practice, 'tower', () => true);
  const tower = host.connect('tower', 'local');
  host.start();
  host.advance(49);
  const id = 'SINGAPORE 32';
  assert.equal(tower.send({ id, intent: { action: 'land' } }).sequence, 1);
  const reply = latest(host);
  host.advance(8);
  const plane = host.view.planes[id];
  assert.equal(plane.phase, 'goaround');
  host.finishReadback(reply);
  host.advance(0.05);
  assert.equal(plane.phase, 'goaround');
  assert.equal(plane.clear, null);
  assert.ok(host.view.events.some((e) => e.radio === 'unablePlan'));
  assert.deepEqual(replayShift(practice, host.view.recording), host.view);
});

test('Ground waits for interpreted taxi and handoff readbacks before moving and checking in on Tower', () => {
  const tower = session('sfoSchedule@630+1');
  const host = createShiftHost(tower, 'combined', () => true);
  const ground = host.connect('ground', 'ground');
  host.start();
  host.advance(32);
  const proposal = ground.send({
    transcript:
      'United 573, please take Alpha Foxtrot Charlie to runway two eight right',
  });
  assert.ok(proposal.resolveInstruction && proposal.id);
  const p = host.view.planes[proposal.id];
  assert.equal(
    proposal.resolveInstruction('taxi runway 28R via A F C').sequence,
    1,
  );
  const taxi = latest(host);
  host.advance(4);
  assert.equal(p.taxiRoute, undefined);
  host.finishReadback(taxi);
  host.advance(1);
  assert.equal(p.taxiRoute, 'A F C');
  while (!p.groundRequest && !host.view.finished) host.advance(1);
  assert.equal(p.groundRequest, 'crossing');
  assert.equal(
    ground.send({ id: p.id, intent: { action: 'contactTower' } }).sequence,
    2,
  );
  const handoff = latest(host);
  const checkIns = () =>
    host.view.events.filter(
      (e) => e.id === p.id && e.radio === 'departureCrossingCheckIn',
    );
  host.advance(3);
  assert.equal(p.controller, 'ground');
  assert.equal(checkIns().length, 0);
  host.finishReadback(handoff);
  host.advance(1);
  assert.equal(p.controller, 'tower');
  assert.equal(checkIns().length, 1);
  assert.equal(
    host.view.events.filter((e) => e.kind === 'clearance').length,
    2,
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('Ground can interrupt a taxi readback with a hold, then resume the same route without an early roll', () => {
  const tower = session('sfoSchedule@630+1');
  const host = createShiftHost(tower, 'ground', () => true);
  const ground = host.connect('ground', 'local');
  const send = (action: string) =>
    ground.send({ transcript: 'United 573, San Francisco Ground, ' + action });
  host.start();
  host.advance(38);
  const taxi = send('runway 28R taxi via Alpha Foxtrot Charlie');
  assert.equal(taxi.sequence, 1);
  const p = host.view.planes[taxi.id!];
  const original = latest(host);
  const start = [p.x, p.z];
  assert.ok(send('resume taxi').error);
  assert.ok(host.currentReport(original));
  assert.equal(send('hold position').sequence, 2);
  const hold = latest(host);
  assert.equal(host.currentReport(original), false);
  host.finishReadback(original);
  host.advance(2);
  assert.deepEqual([p.x, p.z], start);
  host.finishReadback(hold);
  host.advance(2);
  assert.equal(p.taxiHeld, true);
  assert.equal(p.taxiRoute, undefined);
  assert.equal(send('resume taxi').sequence, 3);
  const resume = latest(host);
  host.advance(2);
  assert.deepEqual([p.x, p.z], start);
  host.finishReadback(resume);
  host.advance(2);
  assert.notDeepEqual([p.x, p.z], start);
  assert.equal(p.taxiRoute, 'A F C');
  assert.equal(p.pendingTaxi, undefined);
  assert.equal(p.taxiHeld, undefined);
  assert.deepEqual(
    replayShift(tower, JSON.parse(JSON.stringify(host.view.recording))).planes,
    host.view.planes,
  );
});
