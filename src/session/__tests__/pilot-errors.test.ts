import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const tower = session('sfoPacific');
const id = 'SINGAPORE 32';
const click = { id, intent: { action: 'land', runway: '28R' } };
const transcript =
  'Singapore thirty two runway two eight right cleared to land';

for (const [seed, key] of [
  [22, 'confirmParallel'],
  [44, 'callCutOff'],
] as const) {
  test(
    key +
      ' is a question only, and the repeated clearance is read back and executed once',
    () => {
      const host = createShiftHost(tower, 'tower', () => true, seed, {
        pilotErrors: true,
        weather: 'fog',
      });
      const seat = host.connect('tower', 'local');
      host.start();
      const p = host.view.planes[id];
      const initial = structuredClone(p);
      const preview = host.preview(transcript);
      assert.equal(preview?.radio, key);
      assert.deepEqual(host.preview(transcript), preview);
      assert.equal(host.view.recording.pilotExchanges, undefined);
      const reply = seat.send(click);
      assert.equal(reply.sequence, undefined);
      assert.equal(reply.text, preview.text);
      const event = host.view.events.at(-1)!;
      assert.deepEqual(event, preview);
      assert.ok(host.currentReport(event));
      assert.equal(host.playerCommands, 0);
      assert.deepEqual(p, initial);
      assert.deepEqual(replayShift(tower, host.view.recording), host.view);
      const cue = readbackCue(host.mission.id, event);
      const authorized = authorizeCue(cue)!;
      assert.ok(authorized);
      assert.equal(authorizeCue({ ...cue, rwy: '28L' }), null);
      assert.equal(authorizeCue({ ...cue, phrasing: 'brief' }), null);
      const verify = compileReadbackValidation(
        authorized.text,
        authorized.readbackContext,
      );
      assert.ok(verify(reply.text!));
      if (key === 'confirmParallel') {
        assert.match(reply.text!, /two eight left/);
        assert.ok(!verify(reply.text!.replace('left', 'right')));
      }
      host.finishReadback(event);
      assert.equal(host.view.pendingReadbacks, undefined);
      host.advance(1);
      assert.ok(
        seat.send({ transcript: transcript.replace('right', 'left') }).error,
      );
      assert.equal(host.playerCommands, 0);
      assert.equal(host.preview(transcript)?.radio, 'land');
      assert.equal(seat.send({ transcript }).sequence, 1);
      assert.equal(host.currentReport(event), false);
      const accepted = host.view.events.at(-1)!;
      assert.equal(accepted.radio, 'land');
      assert.equal(accepted.rwy, '28R');
      assert.notEqual(p.clear, 'land');
      host.finishReadback(event);
      host.advance(0.1);
      assert.notEqual(p.clear, 'land');
      host.finishReadback(accepted);
      host.advance(0.1);
      assert.equal(p.clear, 'land');
      assert.equal(
        host.view.events.filter((e) => e.radio === 'land').length,
        1,
      );
      assert.deepEqual(
        replayShift(tower, host.view.recording).planes,
        host.view.planes,
      );
    },
  );
}

test('errors are opt-in and never added on short final', () => {
  for (const enabled of [false, true]) {
    const host = createShiftHost(
      tower,
      'tower',
      undefined,
      22,
      enabled ? { pilotErrors: true } : undefined,
    );
    host.start();
    if (enabled) host.advance(20);
    assert.equal(host.connect('tower', 'local').send(click).sequence, 1);
    assert.equal(host.view.planes[id].clear, 'land');
  }
});

test('a missed taxi route is corrected by click, including text-only mode', () => {
  const tower = session('sfoSchedule@813+1');
  const host = createShiftHost(tower, 'ground', undefined, 48, {
    pilotErrors: true,
  });
  host.start();
  host.advance(145);
  const seat = host.connect('ground', 'local');
  const transcript = 'Delta 977 runway one right taxi via Alpha Alpha one';
  const request = seat.send({ transcript });
  const event = host.view.events.at(-1)!;
  assert.equal(event.radio, 'repeatTaxi');
  assert.equal(event.frequency, 'ground');
  const id = request.id!;
  const p = host.view.planes[id];
  assert.ok(host.currentReport(event));
  assert.ok(authorizeCue(readbackCue(host.mission.id, event)));
  assert.equal(host.playerCommands, 0);
  assert.equal(p.taxiRoute, undefined);
  host.advance(2);
  assert.equal(
    seat.send({ id, intent: { action: 'taxi', destination: 'A A1' } }).sequence,
    1,
  );
  assert.equal(p.taxiRoute, 'A A1');
  assert.equal(host.currentReport(event), false);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
