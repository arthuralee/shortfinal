import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { createTower } from '../tower.ts';
import { replayShift } from '../replay/recording.ts';

const sfo = session('sfoSchedule@810+30');
const transcript =
  'Alaska five seventy exit Tango cross runway two eight left, contact ground.';

function rollout() {
  const host = createShiftHost(sfo, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(10.9);
  const { id } = host.view.schedule.find((f) => f.flight === 'ASA570');
  const p = host.view.planes[id];
  assert.equal(seat.send({ id, intent: { action: 'land' } }).sequence, 1);
  host.finishReadback(host.view.events.at(-1));
  host.advance(196.7);
  assert.equal(p.phase, 'rolling');
  const preview = host.preview(transcript);
  assert.ok(preview);
  return { host, seat, p, preview };
}

test('03:33 Alaska 570 has already turned onto Tango before the final transcript arrives', () => {
  const { host, seat, p, preview } = rollout();
  host.advance(5.4);
  assert.equal(p.phase, 'exiting');
  assert.equal(p.exitName, 'T');
  assert.equal(host.preview(transcript)?.text, preview.text);
  assert.equal(seat.send({ transcript }).sequence, 2);
  const reply = host.view.events.at(-1);
  assert.equal(reply.text, preview.text);
  host.advance(3);
  assert.equal(p.surfacePlan, undefined);
  host.finishReadback(reply);
  host.advance(0.05);
  assert.equal(p.phase, 'exiting');
  assert.equal(p.requestedExit, undefined);
  assert.deepEqual(p.surfacePlan, preview.actions.slice(1));
  for (const rejected of [
    transcript.replace('Tango', 'Delta'),
    transcript.replace('Tango', 'when able'),
    transcript.replace('two eight left', 'two eight right'),
    'Alaska 570 exit Tango hold short 28L cross 28L',
    'Alaska 570 cross 28L contact ground',
  ]) {
    assert.equal(host.preview(rejected), undefined, rejected);
    assert(seat.send({ transcript: rejected }).error, rejected);
    assert.deepEqual(p.surfacePlan, preview.actions.slice(1));
  }
  for (let i = 0; i < 14 && p.phase === 'exiting'; i++) host.advance(1);
  assert.equal(p.crossingRunway, '28L');
  assert.equal(p.controller, 'tower');
  host.advance(60);
  assert.equal(p.crossedRunway, '28L');
  assert.equal(p.controller, 'ground');
  assert.equal(host.playerCommands, 2);
  assert.equal(
    host.view.events.filter((e) => e.radio === 'unablePlan').length,
    0,
  );
  assert.equal(
    host.view.events.filter((e) => e.kind === 'clearance' && e.id === p.id)
      .length,
    2,
  );
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('Tower keeps a leading taxiway in the hold, crossing and transfer readbacks', () => {
  const { host, seat, p, preview } = rollout();
  const hold = 'Alaska 570, at Tango, hold short of runway 28L.';
  const cross = 'Alaska 570, on Tango, cross runway 28L, contact Ground.';
  assert.deepEqual(
    host.preview(hold),
    host.preview(hold.replace('at', 'exit at')),
  );
  const duplicate = { ...p, id: 'same-call' };
  assert(
    sfo.parse(hold, { ...host.view.planes, [duplicate.id]: duplicate }).error,
  );
  assert.equal(seat.send({ transcript: hold }).sequence, 2);
  const reply = host.view.events.at(-1);
  assert.equal(
    reply.text,
    'Tango, hold short two eight left, Alaska five seventy.',
  );
  host.finishReadback(reply);
  host.advance(5.4);
  assert.equal(p.phase, 'exiting');
  assert.equal(p.exitName, 'T');
  const plan = [{ action: 'hold', runway: '28L' }];
  assert.deepEqual(p.surfacePlan, plan);
  for (const rejected of [
    cross.replace('Tango', 'Delta'),
    cross.replace('on Tango', 'Tango'),
    cross.replace('570', '571'),
    cross.replace('28L', '28R'),
    cross.replace('28L', '12L'),
    cross.replace('Ground', 'Ground 121.9'),
    cross.replace('cross', 'do not cross'),
    cross.replace('cross', 'after landing traffic cross'),
    hold + ' Cross 28L.',
    'Alaska 570, at Tango, contact Ground.',
  ]) {
    assert.equal(host.preview(rejected), undefined, rejected);
    assert.equal(
      seat.send({ transcript: rejected }).sequence,
      undefined,
      rejected,
    );
    assert.deepEqual(p.surfacePlan, plan);
  }
  assert.deepEqual(host.preview(cross)?.actions, preview.actions);
  assert.deepEqual(
    host.preview(cross.replace('cross runway', 'crossway'))?.actions,
    preview.actions,
  );
  assert.equal(seat.send({ transcript: cross }).sequence, 3);
  const transfer = host.view.events.at(-1);
  assert.equal(transfer.text, preview.text);
  assert.deepEqual(p.surfacePlan, plan);
  host.finishReadback(transfer);
  host.advance(60);
  assert.equal(p.crossedRunway, '28L');
  assert.equal(p.controller, 'ground');
  assert.equal(host.playerCommands, 3);
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('a matching exit cannot bypass opposing traffic in preview or execution', () => {
  const { host, p } = rollout();
  host.advance(5.4);
  const s = host.snapshot().state;
  const geometry = createAirportGeometry(sfo.mission.airport);
  const route = geometry.arrivalExits(p.rwy).find((r) => r.name === p.exitName);
  const end = route.crossings[0].points.at(-1);
  const [x, z] = geometry.localToWorld(geometry.lane(p.rwy), end);
  const other = Object.values(s.planes).find((other) => !other.arrival);
  assert.ok(other);
  Object.assign(other, { phase: 'taxiIn', rwy: p.rwy, x, z });
  other.motion.route = [end];
  const before = structuredClone(s.planes);
  assert.equal(sfo.previewReadback(s, transcript), undefined);
  assert.match(sfo.transmit(s, transcript).error, /opposing taxi traffic/);
  assert.deepEqual(s.planes, before);
  assert.equal(s.recording.commands.length, 1);
});

test('a click accepted on rollout still works when the aircraft vacates during readback', () => {
  const { host, seat, p, preview } = rollout();
  const intent = { actions: preview.actions };
  assert.equal(seat.send({ id: p.id, intent }).sequence, 2);
  const reply = host.view.events.at(-1);
  for (let i = 0; i < 22 && p.phase !== 'vacated'; i++) host.advance(1);
  assert.equal(p.phase, 'vacated');
  assert.equal(p.crossingRunway, undefined);
  host.finishReadback(reply);
  host.advance(0.05);
  assert.equal(p.crossingRunway, '28L');
  assert.deepEqual(p.surfacePlan, [{ action: 'handoffGround' }]);
  assert.equal(
    host.view.events.filter((e) => e.radio === 'unablePlan').length,
    0,
  );
});

test('Valley keeps the actual exit and crossing order at the hold point and rejects stale exit prefixes after crossing', () => {
  const tower = createTower(valleyExpansion);
  const s = tower.fresh();
  const p = s.planes['valley-arrival'];
  const until = (phase: string) => {
    while (!s.finished && p.phase !== phase) tower.step(s, 0.05);
    assert.equal(p.phase, phase);
  };
  assert(tower.command(s, p.id, 'land').text);
  until('holdingCross');
  const start = 'United 55 exit Zulu seven ';
  assert(tower.transmit(s, start + 'cross 25 contact ground').error);
  assert.deepEqual(
    tower.previewReadback(
      s,
      'United 55 cross 25, correction, on Zulu seven, cross 26, hold short 25',
    ),
    tower.previewReadback(s, start + 'cross 26 hold short 25'),
  );
  assert(tower.transmit(s, start + 'cross 26 hold short 25').text);
  assert.equal(p.crossingRunway, '26');
  until('holdingCross');
  assert.equal(p.nextCrossingRunway, '25');
  assert(tower.transmit(s, start + 'cross 25 contact ground').error);
  assert(
    tower.transmit(s, 'United 55 on Zulu seven cross 25 contact ground').error,
  );
  assert.equal(p.phase, 'holdingCross');
});
