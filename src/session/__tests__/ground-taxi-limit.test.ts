import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const sfo = session('sfoSchedule@645+1');
const id = 'SFO-46155189';
const call = 'United 2380, ';
const route = 'runway 28L, taxi via Alpha Foxtrot';
const limit = ', hold short runway 1L';
const transcript = call + route + limit;
const intent = { action: 'taxi', destination: 'A F C', holdRunway: '01L' };

function start(mode: 'ground' | 'combined' = 'combined', playback = false) {
  const host = createShiftHost(sfo, mode, () => playback);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(80);
  return { host, ground, p: host.view.planes[id] };
}

for (const mode of ['ground', 'combined'] as const) {
  test(`${mode} reads back the departure and first crossing together, then stops until transfer`, () => {
    const { host, ground, p } = start(mode, true);
    const startPosition = [p.x, p.z];
    assert.deepEqual(host.previewTaxi(id, 'A F C')?.crossings, ['01L', '01R']);
    assert.equal(host.voiceSeat(transcript), 'ground');
    const preview = host.preview(transcript)!;
    assert.equal(preview.rwy, '28L');
    assert.equal(preview.holdRunway, '01L');
    assert.match(
      preview.text,
      /runway two eight left via Alfa Foxtrot Charlie, hold short of runway zero one left, United/,
    );
    assert.deepEqual(
      host.preview(
        'United twenty three eighty, runway two eight left, taxi via Alpha Foxtrot and hold short of runway one left',
      ),
      preview,
    );
    assert.equal(host.playerCommands, 0);
    const tick = host.tick;
    assert.equal(ground.submit(1, tick, { transcript }).sequence, 1);
    assert.ok(ground.submit(1, tick, { transcript }).error);
    const reply = host.view.events.at(-1)!;
    assert.deepEqual(reply, preview);
    assert.deepEqual(host.view.recording.commands[0].intent, {
      ...intent,
      runway: undefined,
    });
    host.advance(3);
    assert.deepEqual([p.x, p.z], startPosition);
    assert.equal(p.groundRequest, 'taxi');
    host.finishReadback(reply);
    host.advance(115);
    assert.equal(p.taxiRoute, 'A F C');
    assert.equal(p.phase, 'holdingCross');
    assert.equal(p.holdShortRunway, '01L');
    assert.equal(p.groundSpeed, 0);
    assert.equal(p.groundRequest, 'crossing');
    assert.equal(p.controller, 'ground');
    const held = [p.x, p.z];
    for (const order of ['cross runway 1L', 'cross runway 1R', 'continue taxi'])
      assert.ok(ground.send({ transcript: call + order }).error);
    host.advance(20);
    assert.deepEqual([p.x, p.z], held);
    assert.equal(host.playerCommands, 1);
    assert.equal(
      host.view.events.filter((e) => e.id === id && e.radio === 'groundTaxi')
        .length,
      1,
    );
    assert.deepEqual(
      replayShift(sfo, host.view.recording).planes,
      host.view.planes,
    );
  });
}

test('Ground rejects a skipped, off-route, missing or extra runway instruction without issuing a partial taxi', () => {
  const { host, ground, p } = start();
  const tower = host.connect('tower', 'other');
  assert.ok(tower.send({ transcript }).error);
  for (const words of [
    transcript.replace('2380', '2381'),
    transcript.replace('28L', '28R'),
    transcript.replace('1L', '1R'),
    transcript.replace('1L', '1'),
    transcript.replace('1L', '28L'),
    transcript.replace('Alpha Foxtrot', 'Alpha Lima Foxtrot'),
    transcript.replace(' via Alpha Foxtrot', ''),
    transcript + ' then cross runway 1L',
    transcript + ' and monitor tower',
    transcript + limit,
    call + route + ' cross runway 1L hold short runway 1R',
  ]) {
    assert.equal(host.preview(words), undefined, words);
    const result = ground.send({ transcript: words });
    assert.ok(result.error, words);
    assert.equal(result.resolveInstruction, undefined, words);
  }
  for (const invalid of [
    { ...intent, destination: 'A L F C' },
    { ...intent, holdRunway: '01R' },
    { ...intent, destination: undefined },
    { action: 'holdTaxi', holdRunway: '01L' },
  ])
    assert.ok(ground.send({ id, intent: invalid }).error);
  assert.equal(p.groundRequest, 'taxi');
  assert.equal(host.playerCommands, 0);
  assert.equal(ground.send({ id, intent }).sequence, 1);
  assert.equal(host.view.events.at(-1)?.holdRunway, '01L');
  assert.equal(p.taxiRoute, 'A F C');
});

test('interrupting a taxi readback and transferring to Tower both preserve the runway hold', () => {
  const { host, ground, p } = start('combined', true);
  const tower = host.connect('tower', 'tower');
  assert.ok(ground.send({ transcript }).sequence);
  const taxi = host.view.events.at(-1)!;
  const order = (body: string, seconds: number) => {
    assert.ok(ground.send({ transcript: call + body }).sequence);
    host.finishReadback(host.view.events.at(-1)!);
    host.advance(seconds);
  };
  order('hold position', 1);
  host.finishReadback(taxi);
  host.advance(2);
  assert.equal(p.taxiHeld, true);
  assert.equal(p.pendingTaxi?.holdRunway, '01L');
  order('resume taxi', 125);
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.holdShortRunway, '01L');
  const held = [p.x, p.z];
  order('contact tower', 20);
  assert.equal(p.controller, 'tower');
  assert.deepEqual([p.x, p.z], held);
  assert.ok(tower.send({ transcript: call + 'cross runway 1R' }).error);
  assert.ok(tower.send({ transcript: call + 'cross runway 1L' }).sequence);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(60);
  assert.notDeepEqual([p.x, p.z], held);
  assert.equal(p.phase, 'vacated');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('a rejected amendment keeps the original hold and a late readback cannot override an accepted route change', () => {
  const { host, ground, p } = start('combined', true);
  assert.equal(ground.send({ transcript }).sequence, 1);
  const first = host.view.events.at(-1)!;
  const repeat = ground.send({ transcript });
  assert.ifError(repeat.error);
  assert.equal(repeat.sequence, undefined);
  assert.equal(repeat.text, first.text);
  assert.deepEqual(
    host.view.events.filter((event) => event.radio === 'groundTaxi'),
    [first],
  );
  assert.ok(ground.send({ transcript: transcript.replace('1L', '1R') }).error);
  assert.ok(
    ground.send({
      id,
      intent: { action: 'disregardGround', holdRunway: '01L' },
    }).error,
  );
  assert.equal(p.pendingTaxi?.holdRunway, '01L');
  const amended = transcript.replace('Foxtrot', 'Foxtrot at F2');
  assert.equal(ground.send({ transcript: amended }).sequence, 2);
  const second = host.view.events.at(-1)!;
  assert.equal(second.destination, 'A F F2');
  assert.equal(second.holdRunway, '01L');
  host.finishReadback(first);
  host.advance(1);
  assert.equal(p.groundRequest, 'taxi');
  host.finishReadback(second);
  host.advance(125);
  assert.equal(p.taxiRoute, 'A F F2');
  assert.equal(p.holdShortRunway, '01L');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('interpretation cannot omit, add or change a taxi limit or survive a change of Ground controller', () => {
  const { host, ground } = start();
  const offer = (order: string) => {
    const result = ground.send({
      transcript: call + 'i would like you to ' + order,
    });
    assert.ok(result.resolveInstruction);
    return result.resolveInstruction;
  };
  for (const proposal of [
    route,
    route + ', hold short runway 1R',
    route + ' at F2' + limit,
  ])
    assert.ok(offer(route + limit)(proposal).error);
  assert.ok(offer(route)(route + limit).error);
  const late = offer(route + limit);
  const replacement = ground.offer('relief').accept('relief');
  assert.ok(late(route + limit).error);
  assert.equal(host.playerCommands, 0);
  const answer = replacement.send({
    transcript: call + 'i would like you to ' + route + limit,
  });
  assert.equal(answer.resolveInstruction?.(route + limit).sequence, 1);
  assert.equal(host.view.events.at(-1)?.holdRunway, '01L');
});

test('the server checks both taxi runways, flight number and route for controller and pilot', () => {
  const { host, p } = start();
  const pilot = readbackCue(host.mission.id, host.preview(transcript)!);
  const controller = controllerIntentTransmission(p, intent, host.mission)!.cue;
  for (const cue of [pilot, controller]) {
    const line = authorizeCue(cue)!;
    const verify = compileReadbackValidation(line.text, line.readbackContext);
    assert.ok(verify(line.text.replace('zero one left', '1L')));
    for (const changed of [
      line.text.replace('zero one left', '1R'),
      line.text.replace('two eight left', '28R'),
      line.text.replace('United twenty three eighty', 'United 2381'),
      line.text.replace('Foxtrot Charlie', 'Charlie Foxtrot'),
      line.text.replace('hold short of runway zero one left', ''),
    ])
      assert.equal(verify(changed), false, changed);
    for (const altered of [
      { holdRunway: '01R' },
      { holdRunway: '28L' },
      { holdRunway: 1 },
      { destination: 'A L F C' },
      { destination: undefined },
      { scenario: 'sfoSchedule@630+1' },
    ])
      assert.equal(authorizeCue({ ...cue, ...altered }), null);
  }
  assert.equal(authorizeCue({ ...pilot, radio: 'groundTaxiRequest' }), null);
  assert.equal(authorizeCue({ ...controller, action: 'reviseTaxi' }), null);
  assert.equal(
    authorizeCue({
      ...controller,
      station: 'tower',
      action: 'takeoff',
      destination: undefined,
    }),
    null,
  );
});

test('Lake cannot turn a taxiway junction into a runway crossing', () => {
  const tower = junctionTower();
  const host = createShiftHost(tower, 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  const line = 'United one, runway nine, taxi via Alpha Alpha one';
  const regular = host.preview(line)!;
  assert.equal(regular.destination, 'A A1');
  assert.ok(
    ground.send({ transcript: line + ' hold short runway eight' }).error,
  );
  const registry = new Map([[tower.mission.id, tower.mission]]);
  const cue = readbackCue(tower.mission.id, regular);
  assert.ok(authorizeCue(cue, registry));
  assert.equal(authorizeCue({ ...cue, holdRunway: '08' }, registry), null);
  assert.equal(host.playerCommands, 0);
});
