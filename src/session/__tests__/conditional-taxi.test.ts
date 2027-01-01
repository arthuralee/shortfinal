import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { readbackKey } from '../../radio/scheduling/readbacks.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { parseGround } from '../../simulation/ground-radio.ts';
import { SURFACE_SPACING } from '../../simulation/movement/aircraft-dynamics.ts';
import { createShiftHost } from '../shift-host.ts';
import { session } from '../registry.ts';

const order =
  'United one, give way to United two, then continue via Alpha Alpha one';
const after = 'United one, after United two, continue via A A1';
function shift(matching = false, playback = false) {
  const tower = junctionTower(matching);
  const host = createShiftHost(tower, 'combined', () => playback);
  const ground = host.connect('ground', 'ground');
  host.start();
  const send = (transcript: string) => ground.send({ transcript });
  assert.equal(
    ground.send({ id: 'bravo', intent: { action: 'taxi', destination: 'B' } })
      .sequence,
    1,
  );
  if (playback) {
    host.finishReadback(host.view.events.at(-1)!);
    host.advance(0.1);
  }
  const { alpha, bravo } = host.view.planes;
  return { host, tower, ground, send, alpha, bravo };
}

test('conditional taxi holds through the entire conflict and automatically continues the cleared route once', () => {
  const { host, tower, send, alpha, bravo } = shift();
  const preview = host.preview(order);
  assert.ok(preview);
  assert.deepEqual(host.preview(after), preview);
  assert.deepEqual(host.preview('Good day Lake Ground, ' + order), preview);
  assert.deepEqual(
    host.preview(after.replace('after', 'good day Lake Ground, after')),
    preview,
  );
  assert.deepEqual(
    host.preview('United one, after the United, continue via Alpha Alpha one'),
    preview,
  );
  assert.equal(host.voiceSeat(order), 'ground');
  assert.equal(alpha.taxiRoute, undefined);
  assert.equal(send(order).sequence, 2);
  assert.equal(alpha.taxiRoute, 'A A1');
  assert.equal(alpha.trafficSequence?.target, 'bravo');
  assert.equal(alpha.taxiHeld, true);
  assert.deepEqual(host.view.events.at(-1), preview);
  const start = [alpha.x, alpha.z];
  assert.ok(send('United one continue taxi').error);
  for (let i = 0; i < 100 && bravo.z > -550 - SURFACE_SPACING; i++) {
    host.advance(0.5);
    if (bravo.z > -550 - SURFACE_SPACING)
      assert.deepEqual([alpha.x, alpha.z], start);
  }
  assert.ok(bravo.z <= -550 - SURFACE_SPACING);
  host.advance(3);
  assert.ok(alpha.x > start[0]);
  assert.equal(alpha.taxiHeld, undefined);
  assert.equal(alpha.trafficSequence, undefined);
  assert.equal(host.playerCommands, 2);
  assert.equal(host.view.conflicts, 0);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('the condition, traffic and every taxiway survive playback authorization and release', () => {
  const { host, tower, send, alpha } = shift(false, true);
  const registry = new Map([[tower.mission.id, tower.mission]]);
  assert.equal(send(after).sequence, 2);
  const event = host.view.events.at(-1)!;
  assert.equal(
    event.text,
    'Giving way to United two, then continue via Alfa Alfa one, United one.',
  );
  const cue = readbackCue(host.mission.id, event);
  assert.notEqual(
    readbackKey(cue),
    readbackKey({ ...cue, trafficId: 'other' }),
  );
  const approved = authorizeCue(cue, registry)!;
  const validate = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(validate('Giving way to United 2 then continue via A A1 United 1'));
  for (const wrong of [
    'Giving way to United 1 then continue via A A1 United 2',
    'Giving way to United 3 then continue via A A1 United 1',
    'Giving way to United 2 then continue via A1 United 1',
    'Continue via A A1 United 1',
  ])
    assert.ok(!validate(wrong), wrong);
  const intent = host.view.recording.commands.at(-1)!.intent;
  assert.deepEqual(intent, {
    action: 'taxiAfter',
    trafficId: 'bravo',
    destination: 'A A1',
    runway: undefined,
  });
  const controller = controllerIntentTransmission(
    alpha,
    intent,
    tower.mission,
  )!;
  assert.equal(authorizeCue(controller.cue, registry)?.text, controller.text);
  for (const invalid of [
    { ...cue, trafficId: 'alpha' },
    { ...cue, trafficId: 'missing' },
    { ...cue, trafficId: undefined },
    { ...cue, destination: 'A' },
    { ...cue, radio: 'groundTaxi' },
    { ...cue, rwy: '08' },
    { ...controller.cue, action: 'taxi' },
  ])
    assert.equal(authorizeCue(invalid, registry), null);
  host.advance(2);
  assert.equal(alpha.groundRequest, 'taxi');
  assert.equal(alpha.trafficSequence, undefined);
  host.finishReadback(event);
  host.advance(1);
  assert.equal(alpha.taxiHeld, true);
  assert.equal(alpha.trafficSequence?.target, 'bravo');
  assert.equal(
    host.view.events.filter((e) => e.radio === 'groundTaxiAfter').length,
    1,
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('conditional instructions fail closed on wrong, ambiguous, stale or ineligible traffic and extra words', () => {
  const { host, send, alpha } = shift();
  const before = structuredClone(alpha);
  for (const line of [
    after.replace('two', 'three'),
    after.replace('two', 'one'),
    after.replace('two', ''),
    after.replace('A A1', 'A'),
    after.replace('A A1', 'A1 A'),
    after.replace('after', 'before'),
    after.replace('after', 'unless'),
    order.replace('United two', 'United three'),
    after + ' hold short of Bravo',
    after + ' then cross runway 09',
    after + ' and contact Tower',
    after.replace('United two', 'the CRJ'),
  ]) {
    const outcome = send(line);
    assert.ok(outcome.error, line);
    assert.equal(outcome.resolveInstruction, undefined);
  }
  assert.deepEqual(alpha, before);
  assert.equal(host.playerCommands, 1);
  const twins = shift(true);
  assert.ok(twins.send(after).error);
  assert.equal(twins.host.playerCommands, 1);
  host.advance(45);
  assert.ok(send(after).error);
  assert.equal(alpha.groundRequest, 'taxi');
});

test('a CRJ description must identify one live aircraft by actual type', () => {
  const { host, alpha, bravo } = shift();
  const target = { ...bravo, type: 'CRJ9' };
  const another = { ...target, id: 'other', callsign: 'UAL 3', type: 'CRJ2' };
  const parse = (others: (typeof target)[]) =>
    parseGround(
      'United one after the CRJ continue via Alpha Alpha one',
      Object.fromEntries([alpha, ...others].map((p) => [p.id, p])),
      host.mission,
      host.actionOptions,
    );
  assert.equal(parse([target]).trafficId, bravo.id);
  assert.ok(parse([target, another]).error);
  assert.ok(parse([another, target]).error);
  assert.equal(
    parse([target, { ...another, phase: 'parked' }]).trafficId,
    bravo.id,
  );
});

test('an explicit hold replaces a conditional continuation, while an invalid revision cannot release it', () => {
  const { host, send, alpha } = shift();
  assert.ok(send('United one taxi via Alpha Alpha one').sequence);
  host.advance(2);
  assert.ok(send(after).sequence);
  assert.ok(send(after.replace('A A1', 'B')).error);
  assert.equal(alpha.trafficSequence?.target, 'bravo');
  assert.ok(send('United one hold position').sequence);
  host.advance(60);
  assert.equal(alpha.groundSpeed, 0);
  assert.equal(alpha.taxiHeld, true);
  assert.ok(send('United one continue taxi').sequence);
  host.advance(2);
  assert.ok(alpha.groundSpeed > 0);
});

test('a late or superseded conditional readback cannot start a stale taxi plan', () => {
  const { host, send, alpha, tower } = shift(false, true);
  assert.equal(send(after).sequence, 2);
  const late = host.view.events.at(-1)!;
  host.advance(45);
  assert.equal(alpha.groundRequest, 'taxi');
  host.finishReadback(late);
  host.advance(1);
  assert.equal(alpha.groundRequest, 'taxi');
  assert.equal(alpha.taxiRoute, undefined);
  assert.equal(host.view.events.at(-1)?.radio, 'unablePlan');
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );

  const replaced = shift(false, true);
  assert.equal(replaced.send(after).sequence, 2);
  const old = replaced.host.view.events.at(-1)!;
  assert.ok(replaced.send(after.replace('two', 'three')).error);
  assert.ok(replaced.host.currentReport(old));
  assert.equal(
    replaced.send('United one, taxi via Alpha Alpha one').sequence,
    3,
  );
  const revision = replaced.host.view.events.at(-1)!;
  replaced.host.finishReadback(old);
  replaced.host.advance(1);
  assert.equal(replaced.alpha.groundRequest, 'taxi');
  replaced.host.finishReadback(revision);
  replaced.host.advance(1);
  assert.equal(replaced.alpha.trafficSequence, undefined);
  assert.ok(replaced.alpha.groundSpeed > 0);
  assert.deepEqual(
    replayShift(replaced.tower, replaced.host.view.recording).planes,
    replaced.host.view.planes,
  );
});

test('the receiving seat and live target determine whether a conditional taxi can execute', () => {
  const { host, send, alpha, bravo } = shift();
  const tower = host.connect('tower', 'tower');
  assert.ok(tower.send({ transcript: order }).error);
  assert.ok(
    tower.send({
      id: alpha.id,
      intent: { action: 'taxiAfter', destination: 'A A1', trafficId: bravo.id },
    }).error,
  );
  assert.ok(send('United two hold position').sequence);
  assert.ok(send(after).sequence);
  host.advance(40);
  assert.equal(alpha.x, 425);
  assert.equal(alpha.taxiHeld, true);
  assert.ok(send('United two continue taxi').sequence);
  host.advance(50);
  assert.ok(alpha.x > 425);
  assert.equal(host.view.conflicts, 0);
});

test('SFO Ground holds LOT 37 for Swiss 39, then continues the selected route to the ramp', () => {
  const tower = session('sfoSchedule@1201+7');
  const host = createShiftHost(tower, 'ground');
  const seat = host.connect('ground', 'local');
  host.start();
  host.advance(198);
  assert.equal(
    seat.send({ transcript: 'SkyWest 3375 taxi via Yankee Alpha Alpha one' })
      .sequence,
    1,
  );
  host.advance(76);
  assert.equal(
    seat.send({ transcript: 'Swiss 39 taxi via Alpha Foxtrot Charlie' })
      .sequence,
    2,
  );
  host.advance(68);
  const lot = host.view.planes['SFO-46158170'];
  const swiss = host.view.planes['SFO-46158298'];
  const transcript =
    'Lot thirty seven, after Swiss thirty nine, continue via Bravo Delta Alpha Yankee Alpha Mike one Mike four';
  const alternate = transcript.replace('Delta', 'Kilo');
  assert.equal(host.preview(alternate)?.destination, 'B K A Y A M1 M4');
  const preview = host.preview(transcript);
  assert.ok(preview);
  assert.equal(preview.trafficId, swiss.id);
  assert.equal(preview.destination, 'B D A Y A M1 M4');
  const speech = authorizeCue(readbackCue(host.mission.id, preview))!;
  const validate = compileReadbackValidation(
    speech.text,
    speech.readbackContext,
  );
  assert.ok(validate(preview.text));
  assert.ok(!validate(preview.text.replace('Delta', 'Kilo')));
  assert.ok(
    !validate(preview.text.replace('Swiss thirty nine', 'Swiss thirty eight')),
  );
  assert.equal(seat.send({ transcript }).sequence, 3);
  assert.deepEqual(host.view.events.at(-1), preview);
  assert.equal(lot.trafficSequence?.target, swiss.id);
  host.advance(20);
  assert.equal(lot.groundSpeed, 0);
  assert.ok(lot.taxiHeld);
  const start = [lot.x, lot.z];
  host.advance(45);
  assert.ok(Math.hypot(lot.x - start[0], lot.z - start[1]) > 10);
  assert.equal(lot.trafficSequence, undefined);
  assert.equal(lot.taxiRoute, 'B D A Y A M1 M4');
  assert.equal(host.view.conflicts, 0);
  assert.equal(host.playerCommands, 3);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('relative traffic reports are checked from the addressed cockpit', () => {
  const { host, send } = shift();
  const description =
    'United one, give way to the United coming from your right, then continue via Alpha Alpha one';
  assert.equal(host.preview(description), undefined);
  host.advance(2);
  assert.ok(send(description.replace('right', 'left')).error);
  assert.ok(
    send(
      description.replace(
        'United coming from your right',
        'opposite-direction United',
      ),
    ).error,
  );
  assert.ok(
    send(description.replace('United coming', 'American coming')).error,
  );
  assert.equal(host.playerCommands, 1);
  assert.deepEqual(host.preview(description), host.preview(after));
  assert.deepEqual(
    host.preview(description.replace('coming from', 'off')),
    host.preview(after),
  );
  assert.ok(
    send(description.replace('coming from your right', 'off your left')).error,
  );
  assert.equal(send(description).sequence, 2);
  assert.equal(host.view.planes.alpha.trafficSequence?.target, 'bravo');
});
