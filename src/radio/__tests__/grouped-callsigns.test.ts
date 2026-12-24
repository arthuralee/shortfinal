import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { parseGround } from '../../simulation/ground-radio.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { createTower } from '../../simulation/tower.ts';
import { radioCallPattern, sayCall } from '../phraseology/radio-performance.ts';

test('United fifteen oh six previews and executes the scheduled departure handoff once', () => {
  const host = createShiftHost(session('sfoSchedule@759+1'));
  const tower = host.connect('tower', 'local');
  const flight = host.view.schedule.find((row) => row.flight === 'UAL1506');
  assert.ok(flight);
  const { id } = flight;
  host.start();
  while (host.view.t < 300 && host.view.planes[id]?.phase !== 'holding')
    host.advance(1);
  assert.ok(
    tower.send({
      transcript: 'United 1506, runway zero one left, cleared for takeoff.',
    }).text,
  );
  host.advance(60);
  assert.equal(host.view.planes[id].phase, 'airborne');
  const transcript = 'United fifteen oh six, contact departure.';
  const preview = host.preview(transcript);
  assert.equal(preview?.id, id);
  assert.equal(preview?.radio, 'departure');
  const result = tower.send({ transcript });
  assert.equal(result.dialogue, undefined);
  assert.equal(result.text, preview.text);
  assert.equal(host.view.planes[id].controller, 'departure');
  assert.equal(host.playerCommands, 2);
});

test('a zero in the second pair is required, including in corrections and on Ground', () => {
  const mission = defineScenario({
    ...sampleDefinition,
    traffic: [
      {
        ...sampleDefinition.traffic[0],
        id: 'operation-0',
        callsign: 'UAL 1506',
      },
    ],
  });
  const tower = createTower(mission);
  const { planes } = tower.fresh();
  const first = planes['operation-0'];
  for (const [i, number] of ['156', '1507', '1506A'].entries()) {
    const id = 'operation-' + (i + 1);
    planes[id] = { ...first, id, callsign: 'UAL ' + number };
  }
  const onGround = {
    ...first,
    controller: 'ground' as const,
    phase: 'taxi' as const,
  };
  assert.deepEqual(
    parseGround(
      'United fifteen oh six, hold position',
      { [onGround.id]: onGround },
      mission,
      () => [{ action: 'holdTaxi' }],
    ),
    { id: first.id, action: 'holdTaxi' },
  );
  for (const number of [
    'fifteen oh six',
    'fifteen o six',
    '15 oh 6',
    'fifteen 06',
    'fifteen zero six',
    'one five oh six',
  ]) {
    const command = 'United ' + number + ', runway 09 cleared to land';
    assert.equal(tower.parse(command, planes).id, 'operation-0', command);
    assert.equal(tower.addressedPilot(command, planes), 'operation-0');
  }
  assert.equal(
    tower.parse('United fifteen oh six Alpha runway 09 cleared to land', planes)
      .id,
    'operation-3',
  );
  assert.equal(
    tower.parse(
      'United fifteen oh six, go around, correction, United fifteen oh seven, runway 09 cleared to land',
      planes,
    ).id,
    'operation-2',
  );
  for (const number of [
    'fifteen six',
    'fifteen oh six seven',
    'fifteen oh six Bravo',
    'fifteen oh eight',
  ])
    assert.ok(
      tower.parse('United ' + number + ', runway 09 cleared to land', planes)
        .error,
      number,
    );
  const duplicate = { ...planes['operation-0'], id: 'duplicate' };
  assert.ok(
    tower.parse('United fifteen oh six, go around', { ...planes, duplicate })
      .error,
  );
});

test('grouped leading zeros work across operators, without changing pilot speech', () => {
  for (const [call, spoken] of [
    ['AAL 1004', 'American ten oh four'],
    ['DAL 2000', 'Delta twenty oh oh'],
    ['UAL 309', 'United three oh nine'],
    ['AAL 1209', 'American twelve oh nineer'],
  ]) {
    assert.equal(radioCallPattern(call).exec(spoken)?.[0], spoken);
  }
  assert.equal(sayCall('UAL 1506'), 'United fifteen zero six');
});
