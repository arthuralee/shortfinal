import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  lakeCrossingTaxi,
  lakeTaxi,
  northHold,
  junctionTower,
} from '../../certification/fixtures/lake-taxi.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { FOLLOW_SPACING } from '../../simulation/ground/sequencing.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { SURFACE_SPACING } from '../../simulation/movement/aircraft-dynamics.ts';
import type { Point } from '../../simulation/types.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const sfo = session('sfoSchedule@630+1');
const flight = 'United five seventy three, ';
function departure(playback = false) {
  const host = createShiftHost(sfo, 'combined', () => playback);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(32);
  const send = (body: string) => ground.send({ transcript: flight + body });
  const first = send('taxi runway two eight right via Alpha Foxtrot Charlie');
  assert.ok(first.sequence);
  const p = host.view.planes[first.id!];
  if (playback) host.finishReadback(host.view.events.at(-1)!);
  host.advance(2);
  assert.equal(p.taxiRoute, 'A F C');
  return { host, ground, send, p };
}

test('spoken SFO taxiway hold stops at the preview, then a revised taxi uses the remaining route and respects runway holds', () => {
  const { host, p, send } = departure(true);
  const stop = host.previewTaxi(p.id, 'K', true)!.taxi.at(-1)!;
  const text = 'hold short of taxiway Kilo';
  const preview = host.preview(flight + text)!;
  assert.equal(preview.radio, 'groundHoldShortTaxiway');
  const holdCue = readbackCue(host.mission.id, preview);
  const approved = authorizeCue(holdCue)!;
  const valid = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(valid('Holding short of taxiway K, United 573'));
  assert.ok(!valid('Holding short of taxiway G, United 573'));
  assert.equal(authorizeCue({ ...holdCue, destination: 'ZZZ' }), null);
  assert.ok(send(text).sequence);
  const hold = host.view.events.at(-1)!;
  assert.deepEqual(hold, preview);
  assert.equal(p.taxiwayHold, undefined);
  host.finishReadback(hold);
  host.advance(43);
  assert.equal(p.groundSpeed, 0);
  assert.ok(Math.hypot(p.x - stop[0], p.z - stop[1]) < 0.1);
  const route = host
    .actionOptions(p)
    .find(
      (o) =>
        'action' in o &&
        o.action === 'reviseTaxi' &&
        o.destination === 'A L F C',
    )!;
  const tx = controllerIntentTransmission(p, route, host.mission)!;
  assert.match(tx.text, /taxi via Lima Foxtrot Charlie/i);
  assert.equal(authorizeCue(tx.cue)?.text, tx.text);
  assert.ok(
    send('revised taxi instructions, taxi via Lima Foxtrot Charlie').sequence,
  );
  const reply = host.view.events.at(-1)!;
  const cue = readbackCue(host.mission.id, reply);
  assert.equal(reply.destination, 'L F C');
  const readback = authorizeCue(cue)!;
  const revised = compileReadbackValidation(
    readback.text,
    readback.readbackContext,
  );
  assert.ok(revised(reply.text));
  assert.ok(!revised('Taxi via Lima Charlie Foxtrot, United 573.'));
  assert.equal(authorizeCue({ ...cue, destination: 'L C F' }), null);
  assert.equal(p.taxiRoute, 'A F C');
  assert.ok(send('turn right onto Zulu').error);
  host.finishReadback(reply);
  host.advance(1);
  assert.equal(p.taxiRoute, 'A L F C');
  assert.equal(p.taxiwayHold, undefined);
  assert.ok(p.groundSpeed > 0);
  for (let i = 0; !host.view.finished && !p.groundRequest; i++) host.advance(1);
  assert.equal(p.groundRequest, 'crossing');
  assert.equal(p.holdShortRunway, '28L');
  assert.equal(host.playerCommands, 3);
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('Ground distinguishes two turns onto Golf by the complete remaining route', () => {
  const { host, p, send } = departure();
  const turn = 'left turn Golf Bravo Foxtrot Charlie';
  for (const line of [
    'left turn Golf',
    'left turn Golf Foxtrot Charlie',
    'left turn Golf Foxtrot Bravo Charlie',
    'right turn Golf Bravo Foxtrot Charlie',
    'after the CRJ ' + turn,
    turn + ' at Bravo pass behind United two',
    turn + ' hold short of runway 28 left',
  ])
    assert.ok(send(line).error, line);
  assert.equal(p.taxiRoute, 'A F C');
  assert.equal(host.playerCommands, 1);
  const preview = host.preview(flight + turn);
  assert.equal(preview?.destination, 'G B F C');
  assert.equal(
    host.preview(flight + 'turn left onto Golf Lima Foxtrot Charlie')
      ?.destination,
    'G L F C',
  );
  assert.equal(send('let’s go ' + turn).sequence, 2);
  assert.deepEqual(host.view.events.at(-1), preview);
  assert.equal(p.taxiRoute, 'A G B F C');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('continue via needs a complete available revision and never drops a restriction', () => {
  const { host, send, p } = departure();
  for (const suffix of [
    'Golf',
    'Golf Bravo Charlie',
    'Golf Bravo Foxtrot Charlie hold short of Kilo',
  ]) {
    assert.ok(send('continue via ' + suffix).error);
    assert.equal(p.taxiRoute, 'A F C');
  }
  const route = 'continue via Golf Bravo and then Foxtrot Charlie';
  for (const prefix of [
    'now you can just ',
    'that traffic has moved up so you can ',
    'now you can just continue, that traffic moved up so you can ',
  ])
    assert.deepEqual(
      host.preview(flight + prefix + route),
      host.preview(flight + route),
    );
  assert.ok(send('wait until that traffic has moved up then ' + route).error);
  assert.equal(
    send('continue via Golf Bravo and then Foxtrot Charlie').sequence,
    2,
  );
  assert.equal(p.taxiRoute, 'A G B F C');
  assert.equal(host.view.events.at(-1)?.destination, 'G B F C');
});

test('a passed turn, ambiguous continuation, wrong destination, or substituted AI route leaves the old clearance intact', () => {
  const { host, p, send } = departure();
  const before = structuredClone(p);
  for (const line of [
    'turn left onto Golf',
    'turn right on Bravo',
    'taxi to runway 28 left via Lima Foxtrot Charlie',
    'taxi via Lima Charlie',
    'hold short of runway one left',
    'hold short of Kilo then contact tower',
    'hold short of Kilo or Delta',
    'taxi via Lima Foxtrot Charlie unless traffic',
  ])
    assert.ok(send(line).error, line);
  const offer = send('i would like you to taxi via Lima Foxtrot Charlie');
  assert.ok(offer.resolveInstruction);
  assert.ok(offer.resolveInstruction('taxi via G L F C').error);
  assert.deepEqual(p, before);
  assert.equal(host.playerCommands, 1);
  assert.ok(send('hold short Kilo').sequence);
  host.advance(43);
  assert.equal(p.groundSpeed, 0);
  assert.ok(send('continue taxi').sequence);
  host.advance(1);
  assert.ok(p.groundSpeed > 0);
  assert.equal(p.taxiwayHold, undefined);
});

test('an intersection passed during a long readback cannot stop the aircraft retroactively', () => {
  const { host, p, send } = departure(true);
  assert.ok(send('hold short of Kilo').sequence);
  const hold = host.view.events.at(-1)!;
  host.advance(48);
  const at = [p.x, p.z];
  host.finishReadback(hold);
  host.advance(1);
  assert.equal(p.taxiwayHold, undefined);
  assert.notDeepEqual([p.x, p.z], at);
  assert.equal(p.taxiRoute, 'A F C');
  assert.equal(host.view.events.at(-1)?.radio, 'unablePlan');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

function lake(tower = lakeCrossingTaxi(false)) {
  const host = createShiftHost(tower, 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  for (const id of ['alpha', 'bravo'])
    assert.ok(ground.send({ id, intent: { action: 'taxi' } }).sequence);
  const send = (transcript: string) => ground.send({ transcript });
  const { alpha, bravo } = host.view.planes;
  return { tower, host, send, alpha, bravo };
}

test('two callsigns have distinct roles only in an explicit, feasible sequencing instruction', () => {
  const { tower, host, send, alpha, bravo } = lake();
  const line = 'United one, Ground, give way to United two';
  const preview = host.preview(line)!;
  assert.equal(preview.destination, bravo.id);
  const passBehind = 'United one, pass behind United two';
  assert.deepEqual(host.preview(passBehind), preview);
  assert.equal(alpha.trafficSequence, undefined);
  const registry = new Map([[tower.mission.id, tower.mission]]);
  const cue = readbackCue(host.mission.id, preview);
  const pilot = authorizeCue(cue, registry)!;
  const check = compileReadbackValidation(pilot.text, pilot.readbackContext);
  assert.ok(check('Giving way to United 2, United 1.'));
  assert.ok(!check('Giving way to United 1, United 2.'));
  assert.ok(!check('Giving way to United 3, United 1.'));
  for (const destination of ['alpha', 'United two', 'absent'])
    assert.equal(authorizeCue({ ...cue, destination }, registry), null);
  const option = host
    .actionOptions(alpha)
    .find((o) => 'action' in o && o.action === 'giveWay')!;
  const tx = controllerIntentTransmission(alpha, option, host.mission)!;
  assert.equal(authorizeCue(tx.cue, registry)?.text, tx.text);
  assert.match(tx.text, /United one, Give way to United two/i);
  for (const instruction of [
    'United one hold position United two',
    'United one give way to United one',
    'United one give way to United three',
    'United one follow United two',
    'United one give way to United two then hold',
    'United one pass behind the United',
    'United one pass behind United three',
    'United one pass behind United two at Tango',
    'United one after the CRJ pass behind United two',
    'United one give way to United two or United one',
    'follow United one hold position',
  ])
    assert.ok(send(instruction).error, instruction);
  assert.equal(host.playerCommands, 2);
  assert.equal(host.voiceSeat(line), 'ground');
  assert.ok(send(passBehind).sequence);
  assert.deepEqual(alpha.trafficSequence, {
    action: 'giveWay',
    target: 'bravo',
  });
  assert.ok(send('United two yield to United one').error);
  for (let i = 0; i < 60 && bravo.z > -550; i++) host.advance(1);
  assert.ok(bravo.z <= -550 && alpha.x < 600);
  host.advance(15);
  assert.equal(alpha.trafficSequence, undefined);
  assert.ok(alpha.groundSpeed > 0);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
  const twins = lake(lakeCrossingTaxi());
  assert.ok(twins.send('United one give way to United one').error);
  assert.ok(twins.send('United one pass behind United one').error);
  assert.equal(twins.host.playerCommands, 2);
});

test('a spoken follow order maintains an in-trail gap and continue taxi releases it', () => {
  const common: Point[] = [[650, -550], [300, -550], [90, -300], northHold];
  const { host, send, alpha, bravo } = lake(
    lakeTaxi([[1000, -550], ...common], [[900, -550], ...common], true, false),
  );
  assert.ok(send('United one hold position').sequence);
  assert.ok(send('United one follow United two').sequence);
  assert.equal(host.view.events.at(-1)?.radio, 'groundFollow');
  assert.ok(alpha.taxiHeld);
  assert.ok(send('United one resume taxi').sequence);
  assert.equal(alpha.trafficSequence?.target, 'bravo');
  for (let i = 0; i < 50 && alpha.x >= 790; i++) host.advance(1);
  assert.ok(alpha.x < 790);
  assert.ok(alpha.x - bravo.x >= FOLLOW_SPACING - 0.02);
  assert.ok(send('United one continue taxi').sequence);
  assert.equal(alpha.trafficSequence, undefined);
});

test('a named intersection hold leaves the crossing taxiway usable by other traffic', () => {
  const tower = junctionTower();
  const junction = tower.mission.airport.ground!.segments.west[1];
  const { host, send, alpha, bravo } = lake(tower);
  assert.ok(send('United one hold short of Bravo').sequence);
  host.advance(40);
  assert.equal(alpha.groundSpeed, 0);
  assert.ok(alpha.x <= junction[0] - SURFACE_SPACING);
  assert.ok(bravo.z < junction[1] - SURFACE_SPACING);
  assert.ok(send('United one resume taxi').sequence);
  host.advance(35);
  assert.ok(alpha.x > junction[0]);
  assert.equal(host.view.conflicts, 0);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});
