import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../registry.ts';
import { pendingInterpretation } from '../interpretation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';

function rollout(scenario: string, runway: string) {
  const tower = session(scenario);
  const s = tower.fresh('tower', 42);
  tower.activate(s);
  const [id] = tower.mission.seeds.find(
    ([id, rwy]) => rwy === runway && tower.mission.fleet[id].arrival,
  )!;
  const advance = () => tower.step(s, 0.25);
  while (!s.planes[id] && s.t < 1200 && !s.finished) advance();
  const p = s.planes[id];
  assert.ifError(tower.command(s, id, 'land').error);
  while (p.phase !== 'rolling' && s.t < 1400 && !s.finished) advance();
  assert.equal(p.phase, 'rolling');
  const call = (body: string) => p.callsign + ' ' + body;
  const parse = (body: string) => tower.parse(call(body), s.planes);
  const confirm = (body: string) =>
    pendingInterpretation(tower, s, id, call(body));
  return { tower, s, p, advance, parse, call, confirm };
}

test('a right turn at Mike keeps the Ground handoff through rollout and readback', () => {
  const { tower, s, p, advance, parse, call, confirm } = rollout(
    'rainstorm',
    '19R',
  );
  const body = 'Right turn, contact ground.';
  const actions = [{ action: 'exit', exit: 'M' }, { action: 'handoffGround' }];
  for (const phrase of [
    body,
    'Right on Mike contact ground',
    'Turn right Mike contact ground',
    'Turn right at taxiway Mike and contact ground',
  ]) {
    assert.deepEqual(parse(phrase).actions, actions);
    const fallback = confirm(phrase);
    assert.deepEqual(fallback('exit at Mike contact ground')?.actions, actions);
    assert.ok(fallback('exit at Mike')?.error);
    assert.ok(fallback('contact ground')?.error);
  }
  for (const phrase of [
    'next left contact ground',
    'right on Delta contact ground',
    'turn right Delta contact ground',
    'right turn when clear contact ground',
    'right turn hold short of runway 19L contact ground',
  ]) {
    assert.ok(confirm(phrase)('exit at Mike contact ground')?.error, phrase);
  }
  const stale = confirm(body);
  while (p.phase === 'rolling' && s.t < 1500 && !s.finished) advance();
  assert.equal(p.phase, 'exiting');
  assert.equal(stale('exit at Mike contact ground'), undefined);
  assert.ok(parse('left on Mike contact ground').error);
  assert.equal(p.exitName, 'M');
  assert.ifError(tower.transmit(s, call(body), undefined, true).error);
  advance();
  assert.equal(p.controller, 'tower');
  assert.equal(p.surfacePlan, undefined);
  s.recording.commands.at(-1)!.readbackTick = s.recording.ticks;
  for (let i = 0; i < 240 && p.controller === 'tower'; i++) advance();
  assert.equal(p.controller, 'ground');
  assert.deepEqual(replayShift(tower, s.recording).planes, s.planes);
});
test('next left resolves the nearest feasible exit while an ambiguous turn alone needs clarification', () => {
  const { tower, s, p, advance, parse, call, confirm } = rollout(
    'sfoPacific',
    '28R',
  );
  assert.ok(parse('left turn').error);
  assert.ok(parse('next right').error);
  assert.ok(parse('next left on Delta').error);
  assert.deepEqual(parse('next left, contact ground').actions, [
    { action: 'exit', exit: 'T' },
    { action: 'handoffGround' },
  ]);
  assert.deepEqual(parse('left on Delta').actions, [
    { action: 'exit', exit: 'D' },
  ]);
  assert.ok(confirm('next left')('exit at Delta')?.error);
  assert.ifError(tower.transmit(s, call('next left')).error);
  assert.equal(p.requestedExit, 'T');
  while (p.phase === 'rolling' && s.t < 200 && !s.finished) advance();
  assert.equal(p.exitName, 'T');
  assert.ifError(tower.transmit(s, call('next left')).error);
  assert.ok(tower.transmit(s, call('left on Delta')).error);
  assert.equal(p.exitName, 'T');
  assert.equal(p.expediteVacating, undefined);
});
