import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

for (const [entry, spoken, other] of [
  ['C', 'Charlie', 'Foxtrot two'],
  ['F2', 'Foxtrot two', 'Charlie'],
]) {
  test(
    'Tower checks the spoken entry against the actual Ground assignment at ' +
      entry,
    () => {
      const host = createShiftHost(session('sfoPacific'), 'combined');
      const tower = host.connect('tower', 'local');
      const ground = host.connect('ground', 'local');
      host.start();
      host.advance(36);
      const p = host.view.planes['UNITED 234'];
      const taxi =
        'United 234, runway two eight left at ' +
        spoken +
        ', taxi via Yankee Alpha Lima Foxtrot.';
      assert.equal(ground.send({ transcript: taxi }).sequence, 1);
      while (!host.view.finished && p.groundRequest !== 'tower')
        host.advance(1);
      assert.equal(p.phase, 'holding');
      assert.equal(p.departureEntry, entry);
      assert.equal(
        ground.send({ transcript: 'United 234, contact tower.' }).sequence,
        2,
      );
      for (const instruction of [
        'runway 28L at ' + other + ' line up and wait',
        'runway 28L at ' + spoken + ' at ' + other + ' line up and wait',
        'runway 28R at ' + spoken + ' line up and wait',
        'runway 28L at ' + spoken + ' cleared to land',
      ]) {
        const transcript = 'United 234, ' + instruction;
        assert.equal(host.preview(transcript), undefined);
        assert.ok(tower.send({ transcript }).error, transcript);
        assert.equal(p.phase, 'holding');
        assert.equal(p.departureEntry, entry);
      }
      const request =
        'United 234, i would like you to line up and wait runway 28L';
      const qualifier = ' at ' + spoken;
      function interpret(transcript: string, proposal: string) {
        const { resolveInstruction } = tower.send({ transcript });
        assert.ok(resolveInstruction, transcript);
        return resolveInstruction(
          'runway 28L' + proposal + ' line up and wait',
        );
      }
      assert.ok(interpret(request + qualifier, '').error);
      assert.ok(interpret(request, qualifier).error);
      assert.ok(interpret(request + qualifier, ' at ' + other).error);
      assert.equal(host.playerCommands, 2);
      assert.equal(p.phase, 'holding');
      const lineup =
        'United two thirty four, runway two eight left at ' +
        spoken +
        ', line up and wait.';
      assert.equal(host.preview(lineup)?.radio, 'lineup');
      assert.equal(interpret(request + qualifier, ' at ' + entry).sequence, 3);
      host.advance(30);
      assert.equal(p.phase, 'lined');
      const wrong =
        'United 234 runway 28L at ' + other + ' cleared for takeoff';
      assert.match(
        tower.send({ transcript: wrong }).error ?? '',
        /departure entry/,
      );
      assert.equal(p.phase, 'lined');
      const takeoff =
        'United 234, wind 280 at 10, runway 28L at ' +
        entry +
        ', cleared for takeoff.';
      assert.equal(tower.send({ transcript: takeoff }).sequence, 4);
      host.advance(1);
      assert.equal(p.phase, 'rolling');
    },
  );
}
