import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { readbackKey } from '../../radio/scheduling/readbacks.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { createTrafficSequencing } from '../../simulation/ground/sequencing.ts';
import { aircraftSnapshot } from '../../simulation/movement/snapshot.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createShiftHost } from '../shift-host.ts';
import { session } from '../registry.ts';

// KSFO 2030-ground-1168780 and 1800-ground-1892600. Lake substitutes
// known intersecting traffic, callsigns, runway and taxiways.
const taxi = 'United one, runway zero nine, taxi via Alpha Alpha one';
const condition = 'at Bravo, give way to United two';
const order = taxi + ', ' + condition;

function setup(playback = false, mode: 'combined' | 'ground' = 'combined') {
  const tower = junctionTower();
  const host = createShiftHost(tower, mode, () => playback);
  const seat = host.connect('ground', 'local');
  host.start();
  const send = (transcript: string) => seat.send({ transcript });
  const finish = () => host.finishReadback(host.view.events.at(-1)!);
  assert.equal(send('United two taxi via Bravo').sequence, 1);
  if (playback) {
    finish();
    host.advance(0.1);
  }
  const { alpha, bravo } = host.view.planes;
  return { tower, host, send, finish, alpha, bravo, seat };
}

for (const mode of ['ground', 'combined'] as const)
  test(
    mode +
      ' approaches the named junction but cannot pass until traffic clears it',
    () => {
      const { host, tower, send, alpha, bravo } = setup(false, mode);
      const preview = host.preview(order);
      assert.ok(preview);
      for (const target of [
        'United',
        'the United',
        'company 73',
        'company seven three seven',
      ])
        assert.deepEqual(
          host.preview(order.replace('United two', target)),
          preview,
        );
      assert.equal(send('United two hold position').sequence, 2);
      assert.equal(send(order).sequence, 3);
      assert.deepEqual(host.view.events.at(-1), preview);
      assert.equal(alpha.taxiwayHold?.taxiway, 'B');
      const start = alpha.x;
      host.advance(20);
      assert.ok(alpha.x > start && alpha.x < 600);
      assert.equal(alpha.groundSpeed, 0);
      const stopped = alpha.x;
      assert.ok(send('United one continue taxi').error);
      assert.ok(send(order).error);
      host.advance(15);
      assert.equal(alpha.x, stopped);
      assert.equal(
        host.view.events.filter((e) => e.radio === 'groundWaiting').length,
        0,
      );
      host.advance(23);
      assert.equal(
        host.view.events.filter((e) => e.radio === 'groundWaiting').length,
        1,
      );
      const waiting = host.view.events.find(
        (e) => e.radio === 'groundWaiting',
      )!;
      assert.ok(host.currentReport(waiting));
      assert.equal(send('United two continue taxi').sequence, 4);
      host.advance(18);
      assert.equal(alpha.x, stopped);
      host.advance(20);
      assert.ok(bravo.z < -630 && alpha.x > 600);
      assert.equal(host.currentReport(waiting), false);
      assert.equal(alpha.taxiwayHold, undefined);
      assert.equal(alpha.trafficSequence, undefined);
      assert.equal(host.view.conflicts, 0);
      assert.equal(host.playerCommands, 4);
      assert.deepEqual(
        replayShift(tower, host.view.recording).planes,
        host.view.planes,
      );
    },
  );

test('a reroute by the named traffic does not release the taxiway limit', () => {
  const { send, alpha, bravo } = setup();
  assert.ok(send(order).sequence);
  const follower = structuredClone(alpha);
  const target = { ...aircraftSnapshot(bravo), taxiRoute: 'changed' };
  const sequencing = createTrafficSequencing(() => assert.fail('Plan changed'));
  assert.equal(sequencing.releasePassedTraffic(follower, [target]), 'unable');
  assert.equal(follower.trafficSequence, undefined);
  assert.equal(follower.taxiwayHold?.taxiway, 'B');
});

test('a junction condition cannot release an explicit hold position', () => {
  const { host, send, alpha } = setup();
  assert.ok(send(taxi).sequence);
  host.advance(2);
  assert.ok(send('United one hold position').sequence);
  assert.ok(send('United one, ' + condition).error);
  assert.equal(alpha.taxiHeld, true);
  assert.equal(alpha.trafficSequence, undefined);
  host.advance(30);
  assert.ok(alpha.x < 519);
  assert.equal(alpha.groundSpeed, 0);
});

test('a moving aircraft can receive a junction limit, then replace it with an explicit stop', () => {
  const { host, send, alpha } = setup();
  assert.ok(send(taxi).sequence);
  host.advance(2);
  assert.ok(send('United one, ' + condition).sequence);
  assert.ok(send('United one hold position').sequence);
  host.advance(42);
  assert.equal(alpha.trafficSequence, undefined);
  assert.equal(alpha.groundSpeed, 0);
  assert.ok(alpha.x < 519);
  assert.ok(send('United one continue taxi').sequence);
  host.advance(15);
  assert.ok(alpha.x > 519);
});

test('a junction readback preserves route, traffic and limit through authorization and deferred execution', () => {
  const { host, tower, send, finish, alpha } = setup(true);
  assert.equal(send(order).sequence, 2);
  const reply = host.view.events.at(-1)!;
  const cue = readbackCue(host.mission.id, reply);
  const registry = new Map([[tower.mission.id, tower.mission]]);
  const approved = authorizeCue(cue, registry)!;
  assert.equal(approved.text, reply.text.replaceAll(',', ''));
  const valid = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(valid(reply.text));
  assert.match(reply.text, /at Bravo, giving way to United two/);
  assert.ok(!valid(reply.text.replace('at Bravo', 'at Alpha')));
  assert.ok(!valid(reply.text.replace('United two', 'United three')));
  assert.notEqual(
    readbackKey(cue),
    readbackKey({ ...cue, yieldAt: undefined }),
  );
  const intent = host.view.recording.commands.at(-1)!.intent;
  const controller = controllerIntentTransmission(
    alpha,
    intent,
    tower.mission,
  )!;
  assert.equal(authorizeCue(controller.cue, registry)?.text, controller.text);
  for (const bad of [
    { ...cue, yieldAt: 'X' },
    { ...cue, radio: 'groundTaxi' },
    { ...controller.cue, yieldAt: 'X' },
    { ...cue, holdRunway: '08' },
  ])
    assert.equal(authorizeCue(bad, registry), null);
  host.advance(1);
  assert.equal(alpha.taxiwayHold, undefined);
  finish();
  host.advance(0.2);
  assert.ok(alpha.trafficSequence?.waitForPass?.junction);
  assert.equal(
    host.view.events.filter((e) => e.radio === 'groundTaxiAfter').length,
    1,
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('invalid, late or stale junction proposals cannot start or silently change a route', () => {
  const { host, send, alpha, finish } = setup(true);
  for (const invalid of [
    order.replace('Bravo', 'Kilo'),
    order.replace('zero nine', 'zero eight'),
    order.replace('United two', 'United three'),
    order + ' unless able',
    order + ' then cross 09',
    order.replace('at Bravo', 'hold short 08 at Bravo'),
    'United one ' + condition,
  ]) {
    assert.ok(send(invalid).error, invalid);
  }
  assert.equal(host.playerCommands, 1);
  assert.equal(send(order).sequence, 2);
  const reply = host.view.events.at(-1)!;
  host.advance(38);
  host.finishReadback(reply);
  host.advance(1);
  assert.equal(alpha.groundRequest, 'taxi');
  assert.equal(alpha.taxiwayHold, undefined);
  assert.ok(send(order).error);
  assert.ok(send(taxi).sequence);
  finish();
  host.advance(1);
  assert.ok(alpha.groundSpeed > 0);
});

test('Ground corrections replace one complete route, preserving restrictions and callsign boundaries', () => {
  const tower = session('sfoSchedule@1200+1');
  const host = createShiftHost(tower, 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(71);
  const first =
    'United 2409, San Francisco Ground, good afternoon, runway one left taxi via Alpha Mike';
  const last = 'runway one left taxi via Bravo';
  for (const invalid of [
    'do not ' + last,
    'cross runway one left',
    'United 2410 ' + last,
    last + ' actually ' + first,
    'runway 1R taxi via Bravo',
    'taxi via Bravo or Alpha',
  ])
    assert.ok(
      ground.send({ transcript: first + ', correction, ' + invalid }).error,
      invalid,
    );
  for (const marker of [
    'actually',
    'correction',
    'make that',
    'disregard that',
  ]) {
    const preview = host.preview(first + ', ' + marker + ', ' + last);
    assert.equal(preview?.destination, 'B');
  }
  assert.equal(
    ground.send({ transcript: first + ', actually, ' + last + ', thanks' })
      .sequence,
    1,
  );
  assert.equal(host.view.planes['SFO-46158231'].taxiRoute, 'B');
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
