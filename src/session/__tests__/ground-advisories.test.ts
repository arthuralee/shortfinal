import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const sfo = session('sfoSchedule@630+1');
const departure = 'SFO-46155078';
const address = 'United 573, San Francisco Ground, ';
const spokenTaxi =
  'please take Alpha Lima Foxtrot Charlie to runway two eight right';
const taxi = 'taxi runway 28R via A L F C';
const birds = 'caution birds reported near the ramp';
const wind = 'wind calm';
const transmission = `${address}${wind}, ${spokenTaxi}, ${birds}.`;

function start(playback = false, mission = sfo, time = 32) {
  const host = createShiftHost(mission, 'combined', () => playback);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(time);
  return { host, ground };
}

type GroundSeat = ReturnType<typeof start>['ground'];

function offer(ground: GroundSeat, transcript: string) {
  const result = ground.send({ transcript });
  assert.equal(result.dialogue?.transmission, transcript);
  assert.ok(result.resolveInstruction);
  assert.equal(result.sequence, undefined);
  return result.resolveInstruction;
}

test('Ground clears taxi with quoted advisories and waits for the readback before moving', () => {
  const { host, ground } = start(true);
  const plane = host.view.planes[departure];
  const initialMotion = structuredClone(plane.motion);
  assert.equal(plane.groundRequest, 'taxi');
  assert.equal(host.voiceSeat(transmission), 'ground');
  assert.equal(host.preview(transmission), undefined);
  const resolve = offer(ground, transmission);
  assert.equal(host.playerCommands, 0);
  host.advance(1);
  const acceptanceTick = host.tick;
  assert.equal(resolve(taxi, [wind, birds]).sequence, 1);

  const clearances = host.view.events.filter(
    (event) => event.kind === 'clearance' && event.id === departure,
  );
  assert.equal(clearances.length, 1);
  const [readback] = clearances;
  assert.equal(readback.radio, 'groundTaxi');
  assert.equal(readback.frequency, 'ground');
  assert.equal(readback.rwy, '28R');
  assert.equal(readback.destination, 'A L F C');
  assert.equal(readback.t, host.view.t);
  assert.match(readback.text, /via Alfa Lima Foxtrot Charlie/i);
  assert.doesNotMatch(readback.text, /wind|birds/i);
  assert.equal(
    host.view.events.filter(
      (event) => event.kind === 'tx' && event.text === `YOU · ${transmission}`,
    ).length,
    1,
  );
  assert.deepEqual(host.view.recording.commands[0]?.intent, {
    action: 'taxi',
    destination: 'A L F C',
    runway: undefined,
  });
  assert.equal(host.view.recording.commands[0]?.tick, acceptanceTick);
  const accepted = host.snapshot();
  assert.ok(resolve(taxi, [wind, birds]).error);
  assert.deepEqual(host.snapshot(), accepted);

  host.advance(3);
  assert.equal(plane.groundRequest, 'taxi');
  assert.deepEqual(plane.motion, initialMotion);
  host.finishReadback(readback);
  host.advance(3);
  assert.equal(plane.taxiRoute, 'A L F C');
  assert.ok(plane.groundSpeed > 0);
  assert.equal(host.playerCommands, 1);
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('Ground keeps the local Tower frequency when a Lake transfer includes a traffic advisory', () => {
  const lake = createTower(defineScenario(sampleDefinition));
  const { host, ground } = start(false, lake, 0);
  const traffic = 'traffic is a company jet pushing back';
  const transcript = `United 77 Lake Ground contact tower on 120.300 ${traffic}`;
  for (const proposal of ['contact tower', 'contact tower 120.350']) {
    assert.ok(offer(ground, transcript)(proposal, [traffic]).error);
    assert.equal(host.view.planes['UAL 77'].controller, 'ground');
  }
  const resolve = offer(ground, transcript);
  assert.equal(resolve('contact tower 120.300', [traffic]).sequence, 1);
  assert.equal(host.view.planes['UAL 77'].controller, 'tower');
  const readbacks = host.view.events.filter((e) => e.kind === 'clearance');
  assert.equal(readbacks.length, 1);
  assert.equal(readbacks[0].radio, 'groundContactTower');
  assert.equal(readbacks[0].text, 'Over to Tower, United seventy seven.');
});

test('Ground rejects swapped routes and missing or inexact advisory evidence', () => {
  const { host, ground } = start();
  assert.ok(host.previewTaxi(departure, 'A F C'));
  assert.ok(host.previewTaxi(departure, 'A L F C'));
  const before = host.snapshot();
  const cases: [string, string[]?][] = [
    ['taxi runway 28R via A F C', [wind, birds]],
    [taxi],
    [taxi, [wind]],
    [taxi, [wind, 'caution birds reported near ramp']],
    [taxi, [wind, 'Caution birds reported near the ramp']],
  ];
  for (const [proposal, advisories] of cases) {
    const resolve = offer(ground, transmission);
    assert.ok(
      resolve(proposal, advisories).error,
      JSON.stringify([proposal, advisories]),
    );
    assert.ok(resolve(taxi, [wind, birds]).error);
  }
  assertRejected(host, before);
});

function assertRejected(
  host: ReturnType<typeof start>['host'],
  before: ReturnType<typeof host.snapshot>,
) {
  const after = host.snapshot();
  assert.deepEqual(after.state.planes, before.state.planes);
  assert.deepEqual(
    after.state.recording.commands,
    before.state.recording.commands,
  );
  assert.deepEqual(after.history, before.history);
  assert.equal(
    after.state.events.some((e) => e.kind === 'clearance'),
    false,
  );
}

test('Ground cannot use claimed advisories to erase alternatives, restrictions, identifiers or a wrong address', () => {
  const { host, ground } = start();
  const before = host.snapshot();
  const cases = [
    [`${address}${spokenTaxi} or via Alpha Foxtrot Charlie, ${birds}.`, birds],
    [`${address}${spokenTaxi} after the tug clears, ${birds}.`, birds],
    [
      `${address}please take Alpha Lima, ${birds}, Foxtrot Charlie to runway two eight right.`,
      birds,
    ],
    [
      `${address}${spokenTaxi}, caution hold position.`,
      'caution hold position',
    ],
    [
      `${address}${spokenTaxi}, traffic is clear so taxi after it passes.`,
      'traffic is clear so taxi after it passes',
    ],
    [
      `${address}${spokenTaxi}, caution birds near taxiway Foxtrot.`,
      'caution birds near taxiway Foxtrot',
    ],
    [
      `${address}${spokenTaxi}, caution birds near gate Foxtrot eleven.`,
      'caution birds near gate Foxtrot eleven',
    ],
    [
      `${address}${spokenTaxi}, caution birds near runway two eight left.`,
      'caution birds near runway two eight left',
    ],
    [
      `${address}caution birds reported between Alpha and Lima, ${spokenTaxi}.`,
      'caution birds reported between Alpha and Lima',
    ],
    [
      address + spokenTaxi + ', caution birds near Delta',
      'caution birds near Delta',
    ],
    [address + spokenTaxi + ', caution birds on A', 'caution birds on A'],
    [transmission.replace('San Francisco Ground', 'Oakland Ground'), birds],
    [transmission.replace('United 573', 'United 574'), birds],
  ];
  for (const [transcript, advisory] of cases) {
    const result = ground.send({ transcript });
    const advisories = transcript.includes(wind)
      ? [wind, advisory]
      : [advisory];
    assert.ok(
      (result.resolveInstruction?.(taxi, advisories) ?? result).error,
      transcript,
    );
  }
  assertRejected(host, before);
});

test('Ground cannot accept a quoted advisory proposal after a seat handoff', () => {
  const { host, ground } = start();
  const resolve = offer(ground, transmission);
  ground.offer('relief').accept('relief');
  const before = host.snapshot();
  assert.ok(resolve(taxi, [wind, birds]).error);
  assert.deepEqual(host.snapshot(), before);
});
