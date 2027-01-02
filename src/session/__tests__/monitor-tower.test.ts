import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import {
  airport,
  scenario,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { createTower } from '../../simulation/tower.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const id = 'UNITED 234';
const monitor = { action: 'monitorTower', destination: 'H' };
const sfo = session('sfoPacific');
function taxi(mode: 'ground' | 'combined' = 'combined', playback = false) {
  const host = createShiftHost(sfo, mode, () => playback);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(30);
  assert.equal(
    ground.send({ id, intent: { action: 'taxi', destination: 'Y A L F C' } })
      .sequence,
    1,
  );
  if (playback) host.finishReadback(host.view.events.at(-1)!);
  host.advance(1);
  const p = host.view.planes[id];
  const say = (body: string) =>
    ground.send({ transcript: 'United 234, ' + body });
  return { host, ground, p, say };
}

for (const mode of ['ground', 'combined'] as const)
  test(
    mode +
      ': pass Hotel before silently monitoring Tower and continue to the hold',
    () => {
      const { host, p, say, ground } = taxi(mode);
      const before = host.view.events.length;
      const next = p.motion.route[1];
      const utterance = 'passing Hotel, monitor Tower on 118.700';
      const preview = host.preview('United 234, ' + utterance);
      assert.equal(preview?.destination, 'H');
      assert.equal(p.monitorAt, undefined);
      assert.equal(host.view.events.length, before);
      assert.equal(say(utterance).sequence, 2);
      const event = host.view.events.at(-1)!;
      assert.deepEqual(event, preview);
      assert.equal(event.t, host.view.t);
      assert.equal(event.frequency, 'ground');
      assert.equal(event.radio, 'groundMonitorTower');
      assert.match(event.text, /monitoring tower passing taxiway hotel/i);
      assert.equal(p.controller, 'ground');
      assert.equal(p.monitorAt?.taxiway, 'H');
      assert.ok(ground.send({ id, intent: monitor }).error);
      assert.ok(say('passing Kilo, monitor Tower').error);
      assert.equal(host.playerCommands, 2);
      host.advance(8);
      assert.equal(p.controller, 'ground');
      for (let i = 0; i < 80 && p.controller === 'ground'; i++)
        host.advance(0.05);
      assert.deepEqual([p.motion.x, p.motion.z], next);
      assert.equal(p.controller, 'tower');
      assert.equal(p.phase, 'taxiIn');
      assert.equal(p.clear, null);
      assert.equal(p.monitorAt, undefined);
      assert.equal(host.view.evaluation.departures, mode === 'ground' ? 1 : 0);
      assert.ok(ground.send({ id, intent: { action: 'holdTaxi' } }).error);
      if (mode === 'combined') {
        const tower = host.connect('tower', 'other');
        assert.ok(
          tower.send({ id, intent: { action: 'takeoff', runway: p.rwy } })
            .error,
        );
      }
      assert.equal(
        host.view.events.slice(before).filter((e) => e.id === id && e.radio)
          .length,
        1,
      );
      assert.deepEqual(
        replayShift(sfo, host.view.recording).planes,
        host.view.planes,
      );
    },
  );

test('a passing point must be unique and ahead on the current route, with the correct frequency', () => {
  const { host, p, say, ground } = taxi();
  for (const bad of [
    'passing Mike one monitor Tower',
    'passing Hotel monitor Tower 121.8',
    'passing Hotel contact Tower',
    'monitor Tower',
    'passing Hotel monitor Tower and cross 28L',
    'monitor Tower passing Hotel and Lima',
  ])
    assert.ok(say(bad).error, bad);
  assert.ok(ground.send({ id, intent: { action: 'monitorTower' } }).error);
  assert.equal(p.controller, 'ground');
  assert.equal(host.playerCommands, 1);
  assert.equal(say('monitor Tower passing taxiway Hotel').sequence, 2);
  assert.equal(
    say('passing Alpha monitor Tower one one eight point seven').sequence,
    3,
  );
  host.advance(12);
  assert.equal(p.controller, 'ground');
  assert.ok(say('passing Hotel monitor Tower').error);
  assert.equal(p.monitorAt?.taxiway, 'A');
  host.advance(10);
  assert.equal(p.controller, 'tower');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('the click, voice preview and authorized readback agree on the transfer point', () => {
  const { host, p, ground } = taxi();
  const option = host
    .actionOptions(p)
    .find(
      (o) =>
        'action' in o && o.action === 'monitorTower' && o.destination === 'H',
    )!;
  const tx = controllerIntentTransmission(p, option, host.mission)!;
  assert.equal(authorizeCue(tx.cue)?.text, tx.text);
  assert.match(tx.text, /passing taxiway Hotel, monitor Tower/i);
  const event = host.preview(tx.text)!;
  const cue = readbackCue(host.mission.id, event);
  const approved = authorizeCue(cue)!;
  const check = compileReadbackValidation(
    approved.text,
    approved.readbackContext,
  );
  assert.ok(check('Monitoring Tower passing taxiway H, United 234'));
  assert.ok(!check('Monitoring Tower, United 234'));
  assert.ok(!check('Monitoring Tower passing taxiway A, United 234'));
  assert.equal(authorizeCue({ ...cue, destination: 'ZZZ' }), null);
  assert.equal(authorizeCue({ ...tx.cue, destination: 'ZZZ' }), null);
  assert.ok(ground.send({ id, intent: option }).sequence);
  assert.deepEqual(host.view.events.at(-1), event);
  assert.equal(p.controller, 'ground');
});

test('passing the point during playback makes the clearance unable when released', () => {
  const { host, p, ground } = taxi('combined', true);
  assert.ok(ground.send({ id, intent: monitor }).sequence);
  const event = host.view.events.at(-1)!;
  host.advance(12);
  assert.equal(p.monitorAt, undefined);
  host.finishReadback(event);
  host.advance(0.1);
  assert.equal(p.monitorAt, undefined);
  assert.equal(p.controller, 'ground');
  assert.ok(
    host.view.events.some((e) => e.id === id && e.radio === 'unablePlan'),
  );
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('accepted taxi amendments and holds supersede a transfer, rejected instructions leave it intact', () => {
  const { host, p, ground } = taxi();
  const send = (action: string, destination?: string) =>
    ground.send({ id, intent: { action, destination } });
  assert.ok(send('monitorTower', 'H').sequence);
  assert.ok(send('reviseTaxi', 'Z').error);
  assert.equal(p.monitorAt?.taxiway, 'H');
  assert.ok(send('reviseTaxi', 'Y A L F F2').sequence);
  assert.equal(p.monitorAt, undefined);
  assert.ok(send('monitorTower', 'H').sequence);
  assert.ok(send('holdTaxi').sequence);
  assert.equal(p.monitorAt, undefined);
  assert.ok(send('monitorTower', 'H').error);
  assert.ok(send('resumeTaxi').sequence);
  host.advance(12);
  assert.equal(p.controller, 'ground');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('a junction before a pending runway crossing cannot authorize a Tower transfer', () => {
  const host = createShiftHost(session('sfoSchedule@630+1'), 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(32);
  const send = (body: string) =>
    ground.send({ transcript: 'United five seventy three, ' + body });
  const first = send('taxi runway two eight right via Alpha Foxtrot Charlie');
  assert.ok(first.sequence);
  host.advance(2);
  const p = host.view.planes[first.id!];
  assert.ok(host.previewTaxi(p.id, 'K', true));
  assert.ok(
    !host
      .actionOptions(p)
      .some((o) => 'action' in o && o.action === 'monitorTower'),
  );
  assert.ok(send('passing Kilo, monitor Tower').error);
  assert.equal(
    authorizeCue({
      scenario: host.mission.id,
      id: p.id,
      rwy: p.rwy,
      radio: 'groundMonitorTower',
      destination: 'K',
    }),
    null,
  );
  assert.ok(
    ground.send({
      id: p.id,
      intent: { action: 'monitorTower', destination: 'K' },
    }).error,
  );
  assert.equal(p.monitorAt, undefined);
});

test('Lake retains Tower control at the runway without a second check-in or a second handoff', () => {
  const tower = junctionTower();
  const host = createShiftHost(tower, 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  for (const id of ['alpha', 'bravo'])
    assert.ok(ground.send({ id, intent: { action: 'taxi' } }).sequence);
  const p = host.view.planes.alpha;
  const say = (transcript: string) => ground.send({ transcript });
  assert.ok(say('United one, passing Bravo, monitor Tower').sequence);
  const before = host.view.events.length;
  for (let i = 0; i < 400 && p.phase !== 'holding'; i++) host.advance(1);
  assert.equal(p.phase, 'holding');
  assert.equal(p.controller, 'tower');
  assert.equal(p.groundRequest, undefined);
  assert.deepEqual(p.pilotWait, { call: 'readyAgain' });
  assert.ok(
    !host.view.events.slice(before).some((e) => e.id === p.id && e.radio),
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('duplicate callsigns cannot resolve a conditional transfer by route alone', () => {
  const host = createShiftHost(junctionTower(true), 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  for (const id of ['alpha', 'bravo'])
    assert.ok(ground.send({ id, intent: { action: 'taxi' } }).sequence);
  assert.ok(
    ground.send({ transcript: 'United one, passing Bravo, monitor Tower' })
      .error,
  );
  assert.equal(host.view.planes.alpha.monitorAt, undefined);
});

test('interpretation cannot drop or substitute either the transfer point or the frequency', () => {
  const { host, p, say } = taxi();
  for (const proposal of [
    'monitor Tower on 118.7',
    'passing Alpha monitor Tower on 118.7',
    'passing Hotel monitor Tower',
    'passing Hotel monitor Tower on 121.8',
  ]) {
    const offer = say(
      'I would like you to monitor Tower on 118.7 passing Hotel',
    );
    assert.ok(offer.resolveInstruction);
    assert.ok(offer.resolveInstruction(proposal).error);
  }
  assert.equal(p.monitorAt, undefined);
  assert.equal(host.playerCommands, 1);
});

test('a replaced readback cannot arm the earlier point after the new order', () => {
  const { host, p, say } = taxi('combined', true);
  assert.ok(say('passing Hotel, monitor Tower').sequence);
  const old = host.view.events.at(-1)!;
  assert.ok(say('passing Alpha, monitor Tower').sequence);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(1);
  host.finishReadback(old);
  host.advance(11);
  assert.equal(p.monitorAt?.taxiway, 'A');
  assert.equal(p.controller, 'ground');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('an out-of-place condition before a callsign cannot turn into an immediate transfer', () => {
  const host = createShiftHost(junctionTower(), 'combined');
  const ground = host.connect('ground', 'local');
  host.start();
  for (const id of ['alpha', 'bravo'])
    assert.ok(ground.send({ id, intent: { action: 'taxi' } }).sequence);
  const p = host.view.planes.alpha;
  for (let i = 0; i < 300 && !p.groundRequest; i++) host.advance(1);
  assert.equal(p.groundRequest, 'tower');
  assert.ok(
    ground.send({ transcript: 'Passing Bravo, United one, monitor Tower' })
      .error,
  );
  assert.equal(p.controller, 'ground');
  assert.ok(ground.send({ transcript: 'United one, monitor Tower' }).sequence);
  assert.equal(p.controller, 'tower');
});

test('a Tower-only departure already on Tower still checks in after taxi', () => {
  const departure = { ...valleyFlights[1], rwy: '27', due: 0 };
  const host = createShiftHost(
    createTower(scenario(airport(), [departure])),
    'tower',
  );
  host.start();
  const p = host.view.planes[departure.id];
  assert.equal(p.phase, 'taxiIn');
  assert.equal(p.controller, 'tower');
  host.advance(25);
  assert.equal(p.phase, 'holding');
  assert.equal(
    host.view.events.filter((e) => e.radio === 'departureCheckIn').length,
    1,
  );
});
