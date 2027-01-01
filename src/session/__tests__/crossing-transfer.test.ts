import assert from 'node:assert/strict';
import { test } from 'node:test';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import { createRadioStats } from '../../radio/scheduling/stats.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const peak = session('sfoSchedule@shift-peak');
const crossing =
  'United five seventy three cross runway zero one left, cross runway zero one right, hold short runway two eight left.';
test('Tower hears a coordinated crossing just before the pilot checks in and waits for the full readback', () => {
  const host = createShiftHost(peak, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(137);
  const stats = createRadioStats();
  stats.transcription({ state: 'started' }, host.view.t);
  const turn = stats.takeTurn(crossing)!;
  const outcome = seat.send({ transcript: crossing });
  stats.duringTurn(turn, () => stats.voiceOutcome(outcome));
  assert.equal(turn.outcome, 'awaiting_transfer');
  const p = host.view.planes[outcome.id!];
  assert.equal(p.phase, 'taxiIn');
  assert.equal(host.playerCommands, 0);
  assert.equal(host.preview(crossing), undefined);
  host.advance(1);
  assert.equal(turn.outcome, 'direct_accepted');
  assert.equal(host.playerCommands, 1);
  const reply = host.view.events.at(-1)!;
  assert.equal(reply.radio, 'crossSequence');
  assert.equal(
    stats.delivery(
      { at: host.view.t, id: p.id, kind: reply.radio! },
      true,
      reply,
    ).turn,
    turn,
  );
  assert.equal(host.view.events.filter((e) => e.kind === 'tx').length, 1);
  const request = host.view.events.find(
    (e) => e.radio === 'departureCrossingCheckIn' && e.id === p.id,
  )!;
  assert.equal(reply.t, request.t);
  host.advance(5);
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.holdShortRunway, '01L');
  host.finishReadback(reply);
  host.advance(1);
  assert.equal(p.crossingRunway, '01L');
  host.advance(190);
  assert.equal(p.holdShortRunway, '28L');
  assert.equal(p.phase, 'holdingCross');
  assert.deepEqual(
    replayShift(peak, host.view.recording).planes,
    host.view.planes,
  );
});
const valley = createTower(valleyExpansion);
function arrival() {
  const host = createShiftHost(valley, 'tower', undefined, 2981);
  const seat = host.connect('tower', 'local');
  host.start();
  const say = (transcript: string) => seat.send({ transcript });
  assert.equal(say('United 55 runway 27 cleared to land').sequence, 1);
  host.advance(104.05);
  assert.equal(say('United 55 contact ground').sequence, 2);
  host.advance(10.45);
  return { host, seat, say, p: host.view.planes['valley-arrival'] };
}
const cross = 'United fifty five cross runway two six';
test('Valley arrival must return to Tower before crossing and replay records only that acceptance', () => {
  const { host, say, p } = arrival();
  assert.ok(say(cross).onTransfer);
  assert.equal(host.playerCommands, 2);
  host.advance(2);
  assert.equal(p.controller, 'tower');
  assert.equal(p.crossingRunway, '26');
  assert.equal(host.playerCommands, 3);
  assert.deepEqual(
    replayShift(valley, host.view.recording).planes,
    host.view.planes,
  );
});
test('no crossing after a timeout, superseding command, pause or seat change', () => {
  for (const invalidate of [
    ({ host }: ReturnType<typeof arrival>) => {
      host.pause(true);
      host.pause(false);
    },
    ({ seat }: ReturnType<typeof arrival>) => seat.disconnect(),
    ({ say }: ReturnType<typeof arrival>) =>
      say('United 55 hold short runway 26'),
    ({ seat }: ReturnType<typeof arrival>) => seat.offer('next').accept('next'),
  ]) {
    const a = arrival();
    assert.ok(a.say(cross).onTransfer);
    invalidate(a);
    a.host.advance(3);
    assert.equal(a.p.phase, 'holdingCross');
    assert.equal(a.host.playerCommands, 2);
  }
  const host = createShiftHost(peak, 'tower');
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(120);
  assert.ok(seat.send({ transcript: 'United 573 cross runway 01R' }).error);
  assert.ok(
    seat.send({
      transcript: 'United 573 cross runway 01L after landing traffic',
    }).error,
  );
  const result = seat.send({ transcript: crossing });
  assert.ok(result.onTransfer);
  host.advance(2);
  assert.match(host.view.events.at(-1)!.text, /still with Ground/);
  host.advance(20);
  assert.equal(host.view.planes[result.id!].phase, 'holdingCross');
  assert.equal(host.playerCommands, 0);
});
