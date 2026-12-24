import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airport, scenario } from '../../certification/fixtures/valley.ts';
import { controllerCue, pilotCue } from '../../radio/authorization.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { register } from '../../scenarios/scenario.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const flight = {
  id: 'VAL-DEPARTURE',
  callsign: 'N723AB',
  due: 0,
  rwy: '27',
  arrival: false,
  type: 'TEST',
  color: '#fff',
};
const field = scenario(airport(), [flight]);
const valley = createTower(field);
const registry = register([field]);

function departure() {
  const host = createShiftHost(valley, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  const p = host.view.planes[flight.id];
  const until = (predicate: () => boolean) => {
    for (let i = 0; i < 3000 && !predicate(); i++) host.advance(0.05);
    assert.ok(predicate(), 'Valley departure did not reach expected state');
  };
  until(() => p.phase === 'holding');
  const takeoff = () => {
    assert.ok(
      seat.send({
        transcript:
          'November seven two three Alpha Bravo, runway two seven cleared for takeoff',
      }).sequence,
    );
    return host.view.events.at(-1)!;
  };
  const cancel = () =>
    seat.send({ transcript: 'N723AB runway 27 cancel takeoff clearance' });
  return { host, seat, p, takeoff, cancel, until };
}

test('Valley can cancel a pending takeoff by voice, even after its readback completed on the same tick', () => {
  const { host, seat, p, takeoff, cancel } = departure();
  const first = takeoff();
  assert.ok(
    host
      .actionOptions(p)
      .some(
        (option) => 'action' in option && option.action === 'cancelTakeoff',
      ),
  );
  assert.ok(seat.send({ transcript: 'N723AC cancel takeoff clearance' }).error);
  assert.ok(
    seat.send({ transcript: 'N723AB runway 09 cancel takeoff clearance' })
      .error,
  );
  assert.ok(host.currentReport(first));
  host.finishReadback(first);
  const before = [p.motion.x, p.motion.z];
  const preview = host.preview('N723AB cancel takeoff clearance');
  assert.equal(preview?.radio, 'cancelTakeoff');
  assert.ok(host.currentReport(first));
  assert.ok(cancel().sequence);
  const reply = host.view.events.at(-1)!;
  assert.equal(reply.radio, 'cancelTakeoff');
  assert.equal(reply.text, preview.text);
  assert.ok(host.currentReport(reply));
  assert.equal(host.currentReport(first), false);
  host.finishReadback(first);
  host.advance(5);
  assert.deepEqual([p.motion.x, p.motion.z], before);
  assert.equal(p.phase, 'holding');
  assert.equal(host.occupied('09'), false);
  assert.deepEqual(
    replayShift(valley, host.view.recording).planes,
    host.view.planes,
  );
  const speech = pilotCue(readbackCue(field.id, reply), registry)!;
  const matches = compileReadbackValidation(
    speech.text,
    speech.readbackContext,
  );
  assert.ok(matches(reply.text));
  assert.equal(matches(reply.text.replace('canceled', 'confirmed')), false);

  const cue = {
    scenario: field.id,
    id: p.id,
    rwy: '27',
    station: 'tower',
    action: 'cancelTakeoff',
  };
  assert.match(controllerCue(cue, registry)!.text, /cancel takeoff clearance/);
  assert.equal(controllerCue({ ...cue, rwy: '09' }, registry), null);
});

test('canceling during lineup preserves the entry path and reciprocal runway occupancy', () => {
  const { host, seat, p, takeoff, until } = departure();
  host.finishReadback(takeoff());
  until(() => p.phase === 'turning' && p.motion.groundSpeed > 1);
  const route = structuredClone(p.motion.route);
  const option = host
    .actionOptions(p)
    .find((option) => 'action' in option && option.action === 'cancelTakeoff')!;
  assert.ok(seat.send({ id: p.id, intent: option }).sequence);
  assert.deepEqual(p.motion.route, route);
  until(() => p.phase === 'lined');
  assert.equal(p.clear, 'lineup');
  assert.equal(p.motion.z, 0);
  assert.equal(p.motion.spd, 0);
  assert.ok(host.occupied('09'));
  const pending = takeoff();
  assert.ok(
    seat.send({ transcript: 'N723AB disregard last transmission' }).sequence,
  );
  host.finishReadback(pending);
  host.advance(1);
  assert.equal(p.phase, 'lined');
  assert.ok(host.occupied('09'));
  host.finishReadback(takeoff());
  until(() => p.phase === 'airborne');
  assert.deepEqual(
    replayShift(valley, host.view.recording).planes,
    host.view.planes,
  );
});

test('a rolling departure brakes immediately and refuses cancellation once it cannot stop on the pavement', () => {
  const { host, seat, p, takeoff, cancel, until } = departure();
  host.finishReadback(takeoff());
  until(() => p.phase === 'rolling' && p.motion.spd >= 15);
  const { x, spd, perf } = p.motion;
  assert.ok(cancel().sequence);
  assert.equal(p.motion.spd, spd);
  host.advance(0.5);
  assert.ok(p.motion.x < x && p.motion.spd < spd && p.motion.spd > 0);
  until(() => p.phase === 'lined');
  assert.ok(Math.abs(p.motion.x - (x - spd ** 2 / (2 * perf.brake))) < 1e-6);
  assert.equal(p.motion.y, 0);
  assert.ok(host.occupied('09'));
  host.finishReadback(takeoff());
  until(
    () => p.motion.spd ** 2 / (2 * perf.brake) + perf.length / 2 > p.motion.x,
  );
  assert.equal(p.motion.y, 0);
  assert.equal(p.phase, 'rolling');
  assert.match(cancel().error!, /too late to stop/i);
  until(() => p.phase === 'rolling' && p.motion.y > 0);
  assert.ok(
    !host
      .actionOptions(p)
      .some(
        (option) => 'action' in option && option.action === 'cancelTakeoff',
      ),
  );
  assert.match(cancel().error!, /too late to stop/i);
  assert.match(
    seat.send({ transcript: 'N723AB disregard last transmission' }).error!,
    /no pending/i,
  );
  until(() => p.phase === 'airborne');
  assert.deepEqual(
    replayShift(valley, host.view.recording).planes,
    host.view.planes,
  );
});

test('each controller can disregard only their own pending instructions', () => {
  const tower = session('sfoPacific');
  const host = createShiftHost(tower, 'combined', () => true);
  const ground = host.connect('ground', 'ground');
  const local = host.connect('tower', 'local');
  host.start();
  host.advance(36);
  const departure = host.view.planes['UNITED 234'];
  const arrival = host.view.planes['SINGAPORE 32'];
  const start = [departure.x, departure.z];
  assert.ok(
    ground.send({
      transcript:
        'United two thirty four, taxi runway two eight left via Yankee Alpha Lima Foxtrot Foxtrot two',
    }).sequence,
  );
  const taxi = host.view.events.at(-1)!;
  assert.ok(
    local.send({ transcript: 'Singapore 32 runway 28R cleared to land' })
      .sequence,
  );
  const landing = host.view.events.at(-1)!;
  assert.ok(
    local.send({ id: departure.id, intent: { action: 'disregard' } }).error,
  );
  assert.ok(
    ground.send({ id: arrival.id, intent: { action: 'disregardGround' } })
      .error,
  );
  assert.ok(
    ground.send({
      transcript: 'United two thirty four, disregard last transmission',
    }).sequence,
  );
  const groundReply = host.view.events.at(-1)!;
  assert.equal(groundReply.frequency, 'ground');
  assert.equal(groundReply.radio, 'groundDisregard');
  assert.ok(host.currentReport(groundReply));
  assert.equal(host.currentReport(taxi), false);
  assert.ok(host.currentReport(landing));
  assert.equal(departure.pendingTaxi, undefined);
  assert.ok(
    local.send({ transcript: 'Singapore 32 disregard last transmission' })
      .sequence,
  );
  assert.equal(host.currentReport(landing), false);
  host.finishReadback(taxi);
  host.finishReadback(landing);
  host.advance(4);
  assert.deepEqual([departure.x, departure.z], start);
  assert.equal(departure.groundRequest, 'taxi');
  assert.equal(arrival.clear, null);
  assert.equal(host.playerCommands, 4);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
