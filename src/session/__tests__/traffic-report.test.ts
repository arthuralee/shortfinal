import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createShiftHost } from '../shift-host.ts';

test('a prolonged conditional wait produces one traffic report and no clearance', () => {
  const tower = junctionTower(false);
  const host = createShiftHost(tower, 'combined');
  const seat = host.connect('ground', 'local');
  host.start();
  const send = (transcript: string) =>
    assert.ok(seat.send({ transcript }).sequence, transcript);
  send('United two taxi via Bravo');
  send('United one after United two continue via Alpha Alpha one');
  send('United two hold position');
  host.advance(25);
  const reports = () =>
    host.view.events.filter((e) => e.radio === 'groundWaiting');
  assert.equal(reports().length, 0);
  host.advance(60);
  assert.equal(reports().length, 1);
  const event = reports()[0];
  assert.ok(host.currentReport(event));
  assert.equal(event.frequency, 'ground');
  assert.equal(event.text, 'United one, still holding for United two.');
  assert.equal(host.playerCommands, 3);
  const registry = new Map([[tower.mission.id, tower.mission]]);
  const cue = readbackCue(host.mission.id, event);
  const approved = authorizeCue(cue, registry)!;
  const verify = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(verify(event.text));
  assert.ok(!verify(event.text.replace('two', 'three')));
  for (const destination of ['alpha', 'missing', undefined])
    assert.equal(authorizeCue({ ...cue, destination }, registry), null);
  send('United two continue taxi');
  host.advance(50);
  assert.equal(host.currentReport(event), false);
  assert.equal(reports().length, 1);
  assert.equal(host.view.planes.alpha.taxiHeld, undefined);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
