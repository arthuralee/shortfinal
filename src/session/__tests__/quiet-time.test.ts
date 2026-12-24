import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  airport,
  scenario,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { createTower } from '../../simulation/tower.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { session } from '../registry.ts';
import { createShiftHost, type ShiftHost } from '../shift-host.ts';

function skip(host: ShiftHost, option: 'next' | 'finish') {
  assert.equal(host.quietTime, option);
  while (host.advanceQuietTime(option)) assert.ok(host.tick < 100_000);
}

test('quiet time stops on the first check-in and a completed shift can run out its clock without altering replay', () => {
  const tower = createTower({
    ...scenario(airport(), [{ ...valleyFlights[1], due: 65 }]),
    fullDuration: true,
  });
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  assert.equal(host.quietTime, undefined);
  host.start();
  host.pause(true);
  assert.equal(host.advanceQuietTime('next'), false);
  assert.equal(host.tick, 0);
  host.pause(false);
  assert.equal(host.advanceQuietTime('finish'), false);
  assert.equal(host.tick, 0);
  skip(host, 'next');
  const p = host.view.planes['valley-departure'];
  assert.equal(p.phase, 'holding');
  assert.equal(host.view.events.at(-1)?.radio, 'departureCheckIn');
  assert.equal(host.quietTime, undefined);
  const tick = host.tick;
  assert.equal(host.advanceQuietTime('next'), false);
  assert.equal(host.tick, tick);
  assert.equal(
    seat.send({ id: p.id, intent: { action: 'takeoff' } }).sequence,
    1,
  );
  skip(host, 'next');
  assert.equal(p.phase, 'airborne');
  assert.equal(host.quietTime, undefined);
  assert.equal(
    seat.send({ id: p.id, intent: { action: 'handoff' } }).sequence,
    2,
  );
  assert.equal(host.view.finished, false);
  skip(host, 'finish');
  assert.equal(host.view.finished, true);
  assert.equal(host.view.moved, 1);
  assert.equal(host.playerCommands, 2);
  assert.deepEqual(replayShift(tower, host.view.recording), host.view);
});

test('Tower cannot skip an intermediate hold even when a previous readback suppresses the pilot check-in', () => {
  const { mission } = session('sfoSchedule@630+1');
  const tower = createTower(
    defineScenario({
      ...mission,
      duration: 900,
      traffic: [
        {
          departureStand: 'concourse-f-long',
          id: 'departure',
          callsign: 'UAL 573',
          rwy: '28R',
          due: 0,
          color: '#fff',
          type: 'B789',
        },
      ],
    }),
  );
  const host = createShiftHost(tower, 'tower');
  const seat = host.connect('tower', 'local');
  host.start();
  skip(host, 'next');
  const p = Object.values(host.view.planes).find((p) => !p.arrival)!;
  assert.equal(p.holdShortRunway, '01L');
  assert.equal(
    seat.send({
      transcript: 'United 573 cross runway 01L hold short runway 01R',
    }).sequence,
    1,
  );
  skip(host, 'next');
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.holdShortRunway, '01R');
  assert.equal(host.quietTime, undefined);
  assert.equal(host.playerCommands, 1);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('time controls respect both staffed frequencies regardless of transmitter selection', () => {
  for (const mode of ['combined', 'ground'] as const) {
    const host = createShiftHost(session('sfoSchedule@630+1'), mode);
    host.connect('ground', 'local');
    if (mode === 'combined') {
      host.connect('tower', 'local');
      host.setTransmitOn('tower');
    }
    host.start();
    assert.equal(host.quietTime, undefined);
    assert.equal(host.advanceQuietTime('next'), false);
    assert.equal(host.tick, 0);
    host.advance(36);
    assert.ok(
      Object.values(host.view.planes).some((p) => p.groundRequest === 'taxi'),
    );
    assert.equal(host.quietTime, undefined);
  }
});
