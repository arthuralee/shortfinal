import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import {
  lakeTaxi,
  northHold,
  southHold,
} from '../../certification/fixtures/lake-taxi.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost, type ShiftHost } from '../shift-host.ts';

const lake = createTower(defineScenario(sampleDefinition));
const windowId = 'sfoSchedule@810+30';

function follow(host: ShiftHost, words: RegExp, selected?: string) {
  const hint = host.hint(selected);
  assert.ok(hint.transmission && hint.id && hint.frequency, hint.reason);
  assert.match(hint.transmission, words);
  assert.equal(host.voiceSeat(hint.transmission), hint.frequency);
  const response = host
    .connect(hint.frequency, 'local')
    .send({ transcript: hint.transmission });
  assert.equal(response.error, undefined);
  assert.equal(response.id, hint.id);
  return hint.id;
}

test('requesting a hint never issues a clearance or changes the shift, and selection scopes it', () => {
  const host = createShiftHost(lake, 'tower', undefined, 7);
  assert.equal(host.hint().transmission, undefined);
  host.start();
  host.advance(1);
  const before = host.snapshot();
  assert.match(
    host.hint().transmission!,
    /United twelve forty three, runway zero nine, cleared to land/,
  );
  assert.match(host.hint('UAL 77').transmission!, /cleared for takeoff/);
  assert.equal(host.hint('absent').transmission, undefined);
  assert.deepEqual(host.snapshot(), before);
  host.advance(30);
  assert.match(host.hint('UAL 77').reason, /UAL 1243 is on final/);
  assert.equal(host.hint('UAL 77').transmission, undefined);
  follow(host, /cleared to land/);
  assert.equal(host.hint('UAL 1243').transmission, undefined);
  host.advance(44);
  assert.equal(host.view.planes['UAL 1243'].phase, 'rolling');
});

test('a pending lineup reserves the runway, and a blocked short final calls for a go-around', () => {
  const host = createShiftHost(lake, 'tower', () => true, 7);
  host.start();
  host.advance(1);
  const result = host
    .connect('tower', 'local')
    .send({
      transcript: 'United seventy seven runway zero nine line up and wait',
    });
  assert.equal(result.error, undefined);
  assert.match(host.hint('UAL 77').reason, /reading back/);
  assert.equal(host.hint().transmission, undefined);
  assert.match(host.hint('UAL 1243').reason, /UAL 77 has clearance/);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(60);
  assert.equal(host.view.planes['UAL 77'].phase, 'lined');
  const id = follow(host, /go around/);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(1);
  assert.equal(host.view.planes[id].phase, 'goaround');
});

test('do not send crews still doing checks onto the runway', () => {
  const tower = lakeTaxi(
    [[90, -300], northHold],
    [[90, -700], southHold],
    false,
    false,
  );
  const host = createShiftHost(tower, 'tower', undefined, 35);
  host.start();
  while (host.view.t < 60 && host.view.planes.alpha.phase !== 'holding')
    host.advance(1);
  assert.match(host.hint('alpha').reason, /checks/);
  assert.equal(host.hint('alpha').transmission, undefined);
});

test('Ground hints use a flyable taxi route and wait for the pilot to reach Tower', () => {
  const host = createShiftHost(session(windowId), 'ground', undefined, 7);
  host.start();
  host.advance(119);
  const before = host.snapshot();
  assert.equal(host.hint().frequency, 'ground');
  assert.deepEqual(host.snapshot(), before);
  const id = follow(
    host,
    /Delta nine seventy seven, taxi to runway zero one right via/,
  );
  host.advance(1);
  assert.equal(host.view.planes[id].phase, 'taxiIn');
  assert.equal(host.hint(id).transmission, undefined);
  host.advance(105);
  follow(host, /contact Tower/, id);
  assert.equal(host.view.planes[id].controller, 'tower');
  assert.equal(host.hint(id).transmission, undefined);
});

test('combined mode explains which transmitter is needed and respects active runway authority', () => {
  const host = createShiftHost(
    session('sfoSchedule@630+1'),
    'combined',
    undefined,
    7,
  );
  host.start();
  host.advance(32);
  host.setTransmitOn('tower');
  assert.match(host.hint().reason, /Select Ground/);
  assert.equal(host.hint().transmission, undefined);
  host.setTransmitOn('both');
  const id = follow(host, /taxi to runway two eight right/);
  host.advance(109);
  assert.equal(host.view.planes[id].phase, 'holdingCross');
  follow(host, /contact Tower/, id);
  assert.equal(host.hint(id).frequency, 'tower');
});

test('Tower hints follow a departure through climb and handoff, then stop', () => {
  const host = createShiftHost(session(windowId), 'tower', undefined, 7);
  host.start();
  host.advance(296);
  const id = follow(host, /cleared for takeoff/);
  host.advance(48);
  assert.equal(host.view.planes[id].phase, 'airborne');
  follow(host, /contact NorCal Departure/, id);
  assert.equal(host.hint(id).transmission, undefined);
});

test('Tower suggests each crossing only when needed along an automated Ground route', () => {
  const host = createShiftHost(session(windowId), 'tower', undefined, 7);
  host.start();
  host.advance(542);
  const id = follow(host, /cross runway zero one left\.$/);
  host.advance(1);
  assert.equal(host.view.planes[id].phase, 'crossing');
  assert.equal(host.hint(id).transmission, undefined);
  host.advance(30);
  follow(host, /cross runway zero one right\.$/, id);
  host.advance(1);
  assert.equal(host.view.planes[id].crossingRunway, '01R');
});

test('combined hints follow an arrival from final through its runway exit to the ramp', () => {
  const host = createShiftHost(session('sfoPacific'), 'combined', undefined, 7);
  host.start();
  const id = follow(host, /cleared to land/);
  host.advance(56);
  follow(host, /exit at Tango/, id);
  host.advance(2);
  assert.equal(host.hint(id).transmission, undefined);
  host.advance(56);
  follow(host, /cross runway two eight left/, id);
  host.advance(32);
  follow(host, /contact ground/, id);
  host.advance(2);
  assert.equal(host.hint(id).frequency, 'ground');
  follow(host, /taxi to the ramp/, id);
  host.advance(5);
  assert.equal(host.view.planes[id].phase, 'taxi');
  assert.ok(host.view.planes[id].arrivalTaxi);
  assert.equal(host.hint(id).transmission, undefined);
});
