import type { Aircraft, SurfaceAction } from '../../simulation/types.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSurface } from '../../radio/phraseology/surface-clearance.ts';
import { groundInstruction } from '../../simulation/ground-radio.ts';
import { supportsTowerProposal } from '../command-evidence.ts';
import { lakeExpansion } from '../../certification/fixtures/lake.ts';
import { session } from '../registry.ts';
import { pendingInterpretation } from '../interpretation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';

test('niner is a digit, never a right suffix, across surface, Ground and fallback instructions', () => {
  const plane = {
    id: 'UAL 55',
    callsign: 'UAL 55',
    controller: 'tower',
    phase: 'holdingCross',
  } as Aircraft;
  for (const [words, number] of [
    ['zero niner', '09'],
    ['one niner', '19'],
    ['two niner', '29'],
  ]) {
    for (const [side, suffix] of [
      ['', ''],
      [' left', 'L'],
      [' right', 'R'],
      [' center', 'C'],
    ]) {
      const runway = number + suffix;
      for (const target of [words + side, runway.toLowerCase()]) {
        const crossing = 'cross runway ' + target;
        const parsed = parseSurface(
          'United 55 ' + crossing + ' hold short runway 08',
          { 'UAL 55': plane },
        );
        const actions: SurfaceAction[] = [
          { action: 'cross', runway },
          { action: 'hold', runway: '08' },
        ];
        assert.deepEqual(parsed?.actions, actions, target);
        assert.ok(
          supportsTowerProposal(crossing + ' hold short runway 08', {
            actions,
          }),
        );
        assert.equal(
          groundInstruction(crossing, plane, lakeExpansion, [
            { action: 'crossInactive', runway },
          ]).runway,
          runway,
        );
        if (!side) {
          const right: SurfaceAction = {
            action: 'cross',
            runway: number + 'R',
          };
          assert.equal(
            supportsTowerProposal(crossing, { actions: [right] }),
            false,
          );
          assert.ok(
            groundInstruction(crossing, plane, lakeExpansion, [
              { action: 'crossInactive', runway: right.runway },
            ]).error,
          );
        }
      }
    }
  }
});
test('a Rainstorm crossing preserves the spoken side and Ground handoff through readback and replay', () => {
  const tower = session('rainstorm');
  const s = tower.fresh('tower', 42);
  tower.activate(s);
  const [id] = tower.mission.seeds.find(
    ([id, rwy]) => rwy === '19L' && tower.mission.fleet[id].arrival,
  )!;
  const advance = () => tower.step(s, 0.25);
  while (!s.planes[id] && s.t < 1200 && !s.finished) advance();
  const p = s.planes[id];
  assert.ok(p);
  assert.ifError(tower.command(s, id, 'land').error);
  while (p.phase !== 'holdingCross' && s.t < 1400 && !s.finished) advance();
  assert.equal(p.phase, 'holdingCross');
  const call = (target: string) =>
    p.callsign + ' cross runway ' + target + ' contact ground';
  const proposal = 'cross runway 19R, contact ground';
  for (const target of [
    'one niner',
    'one niner left',
    'one niner right hold short runway 10L',
  ]) {
    assert.ok(
      pendingInterpretation(tower, s, id, call(target))(proposal)?.error,
    );
    assert.ok(tower.transmit(s, call(target)).error);
  }
  const text = call('one niner right');
  const check = pendingInterpretation(tower, s, id, text);
  assert.ok(check('cross runway 19L, contact ground')?.error);
  assert.ok(check('cross runway 19R')?.error);
  assert.deepEqual(check(proposal)?.actions, [
    { action: 'cross', runway: '19R' },
    { action: 'handoffGround' },
  ]);
  const result = tower.transmit(s, text, undefined, true);
  assert.ifError(result.error);
  assert.match(result.text!, /cross one nine right.*ground/i);
  advance();
  assert.equal(p.phase, 'holdingCross');
  s.recording.commands.at(-1)!.readbackTick = s.recording.ticks;
  advance();
  assert.equal(p.phase, 'crossing');
  assert.equal(p.controller, 'tower');
  assert.equal(check(proposal), undefined);
  for (let i = 0; i < 220 && p.controller === 'tower'; i++) advance();
  assert.equal(p.controller, 'ground');
  assert.deepEqual(replayShift(tower, s.recording).planes, s.planes);
});
