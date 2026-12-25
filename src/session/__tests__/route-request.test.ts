import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

for (const inbound of [true, false]) {
  test(
    inbound
      ? 'arrival requests a route from its actual exit to the ramp and waits for Ground'
      : 'Ground can override a departure route request by voice',
    () => {
      const tower = session(
        inbound ? 'sfoSchedule@630+1' : 'sfoSchedule@813+1',
      );
      const host = createShiftHost(tower, 'ground', () => true, 3);
      const seat = host.connect('ground', 'local');
      host.start();
      host.advance(inbound ? 320 : 145);
      const event = host.view.events.find(
        (e) => e.radio === 'groundTaxiRequest' && e.destination,
      )!;
      assert.equal(event.destination, inbound ? 'B D A Y' : 'Y A A1');
      assert.equal(event.frequency, 'ground');
      const p = host.view.planes[event.id!];
      assert.equal(p.taxiRoute, undefined);
      assert.equal(p.groundRequest, 'taxi');
      assert.equal(host.playerCommands, 0);
      assert.ok(
        host
          .actionOptions(p)
          .some(
            (o) =>
              'action' in o &&
              o.action === 'taxi' &&
              o.destination === event.destination,
          ),
      );
      const cue = readbackCue(host.mission.id, event);
      const approved = authorizeCue(cue)!;
      assert.equal(approved.text, event.text.replaceAll(',', ''));
      assert.equal(authorizeCue({ ...cue, destination: 'Z Z Z' }), null);
      const verify = compileReadbackValidation(
        approved.text,
        approved.readbackContext,
      );
      assert.ok(verify(event.text));
      assert.ok(!verify(event.text.replace('Alfa', 'Kilo')));
      const transcript = inbound
        ? 'American twenty three zero nine taxi to the ramp via Bravo Delta Alpha Yankee'
        : 'Delta nine seventy seven runway zero one right taxi via Alpha Alpha one';
      assert.ok(seat.send({ transcript }).sequence);
      const reply = host.view.events.at(-1)!;
      assert.equal(reply.radio, 'groundTaxi');
      const before = [p.x, p.z];
      host.advance(2);
      assert.deepEqual([p.x, p.z], before);
      host.finishReadback(reply);
      host.advance(15);
      assert.equal(p.taxiRoute, inbound ? 'B D A Y' : 'A A1');
      assert.notDeepEqual([p.x, p.z], before);
      assert.equal(host.currentReport(event), false);
      assert.equal(host.playerCommands, 1);
      assert.deepEqual(
        replayShift(tower, host.view.recording).planes,
        host.view.planes,
      );
    },
  );
}
