import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionTower } from '../../certification/fixtures/lake-taxi.ts';
import {
  scenario,
  valleyDepartureEntries,
  valleyFlights,
} from '../../certification/fixtures/valley.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { initiatesCall, superseded } from '../../radio/scheduling/frequency.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const bank = session('sfoSchedule@630+1');
const id = 'SFO-46155078';
const taxi = 'United 573, runway 28R, taxi via Alpha Foxtrot Charlie';
const request = 'United 573, are you ready to taxi?';

// KSFO 2030-ground-0074700. Adapt the final weights exchange to an
// aircraft with a known pushback route. Times are simulation choices.
for (const mode of ['ground', 'combined'] as const)
  test(
    mode +
      ' waits for weights, reports once and still needs an explicit taxi clearance',
    () => {
      const host = createShiftHost(bank, mode, () => true, 24);
      const ground = host.connect('ground', 'ground');
      const say = (transcript: string) => ground.send({ transcript });
      host.start();
      host.advance(33);
      const p = host.view.planes[id];
      const start = [p.x, p.z];
      const first = host.view.events.at(-1)!;
      assert.ok(p.taxiReadyAt! > host.view.t);
      assert.equal(first.radio, 'groundWeights');
      assert.equal(first.frequency, 'ground');
      assert.ok(host.currentReport(first));
      assert.equal(host.quietTime, 'next');
      assert.match(host.hint(id)!.reason, /final weights/);
      assert.deepEqual(host.actionOptions(p), []);
      assert.equal(host.preview(taxi), undefined);
      const advisory = say(
        'United 573, please take Alpha Foxtrot Charlie to runway two eight right, caution birds reported near the ramp',
      );
      assert.ok(advisory.error);
      assert.equal(advisory.dialogue, undefined);
      const early = say(taxi);
      assert.ok(early.error && early.pilotRefusal);
      assert.equal(host.view.events.at(-1)?.radio, 'waitingWeights');
      for (const action of [
        'taxi',
        'taxiAfter',
        'resumeTaxi',
        'contactTower',
        'monitorTower',
      ])
        assert.ok(
          ground.send({ id, intent: { action, destination: 'A F C' } }).error,
        );
      assert.ok(say('United 573, ready for departure?').error);
      assert.ok(say('United 574, ready to taxi?').error);
      assert.ok(say('United 573, report when ready then taxi via Alpha').error);
      for (const query of [
        request,
        "United 573, let me know when you're ready",
        'United 573, ready for taxi?',
      ]) {
        const result = say(query);
        assert.match(result.text!, /still waiting for final weights/i);
        assert.equal(result.sequence, undefined);
        assert.equal(result.dialogue, undefined);
      }
      const response = host.view.events.at(-1)!;
      assert.ok(host.currentReport(response));
      const pausedAt = host.view.t;
      host.pause(true);
      host.advance(90);
      host.pause(false);
      assert.equal(host.view.t, pausedAt);
      assert.ok(p.taxiReadyAt);
      for (let i = 0; i < 10 && host.quietTime === 'next'; i++)
        host.advanceQuietTime('next');
      const ready = host.view.events.at(-1)!;
      assert.equal(ready.radio, 'groundTaxiRequest');
      assert.equal(ready.id, id);
      assert.equal(host.quietTime, undefined);
      assert.equal(host.currentReport(first), false);
      assert.equal(host.currentReport(response), false);
      assert.equal(p.taxiReadyAt, undefined);
      assert.equal(host.playerCommands, 0);
      const cue = readbackCue(bank.mission.id, first);
      assert.ok(initiatesCall(cue));
      assert.equal(
        superseded(cue, readbackCue(bank.mission.id, ready)),
        'answered',
      );
      for (const event of [first, response, ready]) {
        const allowed = authorizeCue(readbackCue(bank.mission.id, event))!;
        assert.ok(allowed);
        const valid = compileReadbackValidation(
          allowed.text,
          allowed.readbackContext,
        );
        assert.ok(valid(event.text));
        assert.ok(
          !valid(
            event.text.replace(
              'United five seventy three',
              'United five seventy four',
            ),
          ),
        );
      }
      for (const bad of [
        { ...cue, destination: 'A F C' },
        { ...cue, rwy: '28L' },
        { ...cue, holdRunway: '01L' },
        { ...cue, scenario: 'sfoPacific' },
      ])
        assert.equal(authorizeCue(bad), null);
      assert.match(say(request).text!, /^Ready for taxi/);
      const answer = host.view.events.at(-1)!;
      assert.equal(say(taxi).sequence, 1);
      const readback = host.view.events.at(-1)!;
      assert.ok(say(request).error);
      host.advance(3);
      assert.deepEqual([p.x, p.z], start);
      host.finishReadback(readback);
      host.advance(4);
      assert.equal(host.currentReport(answer), false);
      assert.ok(p.groundSpeed > 0);
      assert.equal(
        host.view.events.filter(
          (e) => e.id === id && e.radio === 'groundTaxiRequest',
        ).length,
        1,
      );
      assert.deepEqual(
        replayShift(bank, host.view.recording).planes,
        host.view.planes,
      );
    },
  );

test('old seeded recordings, ordinary crews and tower-only shifts keep their original timing', () => {
  const host = createShiftHost(bank, 'ground', undefined, 24);
  host.start();
  host.advance(35);
  const log = structuredClone(host.view.recording);
  delete log.taxiDelays;
  const old = replayShift(bank, log);
  assert.equal(old.planes[id].taxiReadyAt, undefined);
  assert.equal(old.events.at(-1)?.radio, 'groundTaxiRequest');
  for (const [mode, seed] of [
    ['ground', 1],
    ['ground', undefined],
    ['tower', 24],
  ] as const) {
    const other = createShiftHost(bank, mode, undefined, seed);
    other.start();
    other.advance(36);
    assert.equal(other.view.planes[id].taxiReadyAt, undefined);
    assert.equal(
      other.view.events.some((e) => e.radio === 'groundWeights'),
      false,
    );
  }
});

test('Valley limits the weights cue to a departure with pushback and its actual runway', () => {
  const flight = {
    ...valleyFlights[1],
    rwy: '27',
    due: 0,
    departureStand: 'north',
  };
  const mission = scenario(valleyDepartureEntries(), [flight]);
  const tower = createTower(mission);
  const host = createShiftHost(tower, 'ground', undefined, 27, {
    taxiDelays: true,
  });
  const seat = host.connect('ground', 'ground');
  host.start();
  for (let i = 0; i < 90 && !host.view.planes[flight.id]?.taxiReadyAt; i++)
    host.advance(1);
  const event = host.view.events.at(-1)!;
  assert.match(event.text, /Valley Ground.*final weights/);
  const registry = new Map([[mission.id, mission]]);
  const cue = readbackCue(mission.id, event);
  assert.ok(authorizeCue(cue, registry));
  assert.equal(authorizeCue({ ...cue, rwy: '09' }, registry), null);
  assert.match(
    seat.send({ transcript: 'Valley Ground United 55, are you ready to taxi?' })
      .text!,
    /weights/,
  );
  host.advance(80);
  assert.equal(host.view.events.at(-1)?.radio, 'groundTaxiRequest');
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

// KSFO 1800-ground-3566120, 1800-tower-1717240 and 1800-tower-3160020.
test('a monitored departure distinguishes a status check from an explicit request to call ready', () => {
  const practice = session('sfoPacific');
  const host = createShiftHost(practice, 'combined');
  const ground = host.connect('ground', 'local');
  const tower = host.connect('tower', 'other');
  host.start();
  host.advance(30);
  const id = 'UNITED 234';
  const p = host.view.planes[id];
  const tell = (body: string) =>
    tower.send({ transcript: 'United 234, ' + body });
  assert.equal(
    ground.send({ id, intent: { action: 'taxi', destination: 'Y A L F C' } })
      .sequence,
    1,
  );
  host.advance(1);
  assert.equal(
    ground.send({ transcript: 'United 234, passing Hotel monitor tower' })
      .sequence,
    2,
  );
  assert.ok(tell('report when ready').error);
  host.advance(15);
  assert.equal(p.controller, 'tower');
  assert.match(
    tell('are you guys ready for departure?').text!,
    /still taxiing/i,
  );
  assert.equal(p.willCallReady, undefined);
  assert.ok(tell('ready for taxi?').error);
  assert.ok(ground.send({ transcript: 'United 234, report when ready' }).error);
  for (const bad of [
    'report when ready and cross 28L',
    'report when ready unless traffic',
    'report when ready, United 235',
  ]) {
    const rejected = tell(bad);
    assert.equal(rejected.sequence, undefined);
    assert.equal(rejected.dialogue, undefined);
    assert.equal(p.willCallReady, undefined);
  }
  assert.equal(host.preview('United 234, report when ready'), undefined);
  assert.equal(p.willCallReady, undefined);
  for (const words of [
    'report when ready for departure',
    "let me know when you're ready again",
    'say again',
  ])
    assert.match(tell(words).text!, /we'll call ready/i);
  const reply = host.view.events.at(-1)!;
  assert.ok(reply.repeated);
  assert.equal(p.willCallReady, true);
  assert.equal(host.playerCommands, 2);
  assert.equal(
    replayShift(practice, host.view.recording).planes[id].willCallReady,
    true,
  );
  host.advance(370);
  assert.equal(p.phase, 'holding');
  assert.equal(p.clear, null);
  assert.equal(p.willCallReady, undefined);
  const calls = host.view.events.filter(
    (e) => e.id === id && e.radio === 'checksComplete',
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].kind, 'request');
  assert.ok(host.currentReport(calls[0]));
  assert.equal(calls[0].t, p.departureHoldAt);
  assert.ok(authorizeCue(readbackCue(practice.mission.id, calls[0])));
  assert.match(tell('were you ready?').text!, /ready for departure/i);
  assert.equal(tell('runway 28L line up and wait').sequence, 3);
  assert.equal(host.currentReport(calls[0]), false);
  assert.equal(p.phase, 'turning');
  assert.deepEqual(
    replayShift(practice, host.view.recording).planes,
    host.view.planes,
  );
});

for (const early of [true, false])
  test(
    'Lake calls exactly once after both the hold and the checklist when asked ' +
      (early ? 'on taxi' : 'about an immediate departure'),
    () => {
      const airport = junctionTower();
      const host = createShiftHost(airport, 'combined', undefined, 35);
      const ground = host.connect('ground', 'local');
      const tower = host.connect('tower', 'other');
      host.start();
      for (const id of ['alpha', 'bravo'])
        assert.ok(ground.send({ id, intent: { action: 'taxi' } }).sequence);
      assert.equal(
        ground.send({ transcript: 'United one passing Bravo monitor Tower' })
          .sequence,
        3,
      );
      const p = host.view.planes.alpha;
      const say = (text: string) =>
        tower.send({ transcript: 'United one, ' + text });
      host.advance(20);
      if (early) assert.match(say('report ready').text!, /we'll call ready/i);
      host.advance(150);
      assert.equal(p.phase, 'holding');
      assert.ok(p.readyAt! > host.view.t);
      assert.equal(!!p.willCallReady, early);
      const ready = () =>
        host.view.events.filter(
          (e) => e.id === 'alpha' && e.radio === 'checksComplete',
        );
      assert.equal(ready().length, 0);
      assert.match(
        say('can you take an immediate?').text!,
        /unable immediate departure, we'll call ready/i,
      );
      const ask = say('are you guys ready for immediate departure?');
      assert.match(ask.text!, /unable immediate departure, we'll call ready/i);
      const wait = host.view.events.at(-1)!;
      const cue = readbackCue(airport.mission.id, wait);
      assert.ok(
        authorizeCue(cue, new Map([[airport.mission.id, airport.mission]])),
      );
      assert.ok(host.currentReport(wait));
      assert.equal(p.willCallReady, true);
      assert.equal(host.playerCommands, 3);
      assert.ok(say('runway zero nine cleared for immediate takeoff').error);
      const time = p.readyAt!;
      host.advance(time - host.view.t - 0.1);
      assert.equal(ready().length, 0);
      host.advance(5);
      assert.equal(ready().length, 1);
      assert.ok(ready()[0].t >= time);
      assert.equal(host.currentReport(wait), false);
      assert.equal(p.phase, 'holding');
      assert.equal(p.clear, null);
      assert.deepEqual(
        replayShift(airport, host.view.recording).planes,
        host.view.planes,
      );
    },
  );
