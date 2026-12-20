import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShiftHost } from '../shift-host.ts';
import { session } from '../registry.ts';
import { replayShift } from '../../simulation/replay/recording.ts';

const tower = session('sfoPacific');
const land = { id: 'SINGAPORE 32', intent: { action: 'land', runway: '28R' } };
const hold = { id: 'UNITED 234', intent: { action: 'holdPushback' } };
const voice = {
  transcript: 'Singapore 32 runway two eight right cleared to land',
};

test('one clock and accepted command stream for clicks, speech and replay', () => {
  const click = createShiftHost(tower);
  const speech = createShiftHost(tower);
  for (const host of [click, speech]) {
    const seat = host.connect('tower', 'one');
    assert(seat.send(land).error);
    host.start();
    host.start();
    assert.equal(seat.send(host === click ? land : voice).sequence, 1);
    host.advance(0.045);
    assert.equal(host.tick, 0);
    host.pause(true);
    host.advance(5);
    assert(seat.send(voice).error);
    host.pause(false);
    host.advance(0.005);
    assert.equal(host.tick, 1);
    assert.equal(host.playerCommands, 1);
  }
  click.advance(10);
  for (let i = 0; i < 500; i++) speech.advance(0.02);
  assert.deepEqual(click.view.planes, speech.view.planes);
  assert.deepEqual(click.view.recording, speech.view.recording);
  assert.deepEqual(replayShift(tower, click.view.recording), click.view);
  const copy = speech.snapshot();
  copy.state.planes[land.id].phase = 'departed';
  copy.history.length = 0;
  assert.notEqual(speech.view.planes[land.id].phase, 'departed');
  assert.equal(speech.snapshot().history[0].source, 'voice');
});

test('reconnects, stale ticks and revoked handoffs cannot double-submit', () => {
  const host = createShiftHost(tower);
  const first = host.connect('tower', 'one');
  host.start();
  host.advance(0.05);
  assert.match(first.submit(3, 0, land).error, /Stale/);
  const current = host.connect('tower', 'one');
  assert.match(first.send(voice).error, /reassigned/);
  assert.match(current.submit(3, 1, land).error, /Duplicate/);
  assert.throws(() => host.connect('tower', 'two'), /occupied/);
  const old = current.offer('two');
  old.cancel();
  const offer = current.offer('two');
  assert.throws(() => old.accept('two'), /no longer/);
  old.cancel();
  assert.throws(() => offer.accept('three'), /no longer/);
  const next = offer.accept('two');
  current.disconnect();
  assert.match(current.send(voice).error, /reassigned/);
  assert.equal(next.submit(1, 1, land).sequence, 1);
  assert.match(next.submit(1, 1, land).error, /Duplicate/);
  assert.equal(host.snapshot().seats.tower, 'two');
  assert.equal(host.view.recording.commands.length, 1);
});

test('Ground and Tower share ordered operations with automatic relief on disconnect', () => {
  const host = createShiftHost(tower);
  const local = host.connect('tower', 'one');
  const ground = host.connect('ground', 'two');
  host.start();
  assert(ground.send(voice).error);
  assert(ground.send(land).error);
  assert(local.send(hold).error);
  assert.equal(ground.send(hold).sequence, 1);
  assert.equal(local.send(land).sequence, 2);
  host.advance(5);
  assert.equal(host.view.planes[hold.id].phase, 'gate');
  const relief = ground.offer('three').accept('three');
  ground.disconnect();
  assert.equal(host.view.planes[hold.id].pushbackHeld, true);
  relief.disconnect();
  host.advance(0.05);
  assert.equal(host.view.planes[hold.id].phase, 'pushing');
  assert.equal(host.playerCommands, 2);
  assert.deepEqual(
    host.snapshot().history.map((h) => [h.sequence, h.tick, h.source]),
    [
      [1, 0, 'click'],
      [2, 0, 'click'],
      [3, 100, 'automation'],
    ],
  );
  assert.deepEqual(replayShift(tower, host.view.recording), host.view);
});
