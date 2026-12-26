import { towerVocabulary } from '../../server/providers/openai/transcription.ts';
import { encodeRoster } from '../../radio/transcription-roster.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import {
  buildContinuous,
  defineScenario,
  register,
} from '../../scenarios/scenario.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { pilotCue } from '../../radio/authorization.ts';
import { createSessions, session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../replay/recording.ts';

const flight = {
  ...sampleDefinition.traffic[0],
  id: 'D0_test',
  callsign: 'UAL 1243',
  due: -60,
  second: 20,
};
const lake = defineScenario({
  ...sampleDefinition,
  date: '2027-12-31',
  recordedSchedule: {
    flights: [flight],
    presets: [],
    timeZoneLabel: 'Local',
  },
});
const registry = register([lake]);
const tower = createSessions(registry)('lake@live1439');

test('a January movement checks in in December and lands under its original voice clearance', () => {
  const host = createShiftHost(tower, 'tower');
  const seat = host.connect('tower', 'test');
  host.start();
  const [p] = Object.values(host.view.planes);
  assert.equal(p.scheduledOrder, 86420);
  assert.equal(host.view.scheduleDate, '2027-12-31');
  assert.equal(
    seat.send({
      transcript: 'United twelve forty three runway zero nine cleared to land',
    }).error,
    undefined,
  );
  host.advance(59.95);
  assert.equal(host.view.scheduleDate, '2027-12-31');
  host.advance(0.05);
  assert.equal(host.view.t, 60);
  assert.equal(host.view.scheduleDate, '2028-01-01');
  assert.equal(host.view.planes[p.id], p);
  assert.equal(p.clear, 'land');
  host.advance(25);
  assert.equal(p.phase, 'rolling');
  host.pause(true);
  host.advance(30);
  assert.equal(host.view.t, 85);
  host.endSession();
  assert.equal(host.view.finished, true);
  const replay = replayShift(tower, host.view.recording);
  assert.equal(replay.finished, true);
  assert.deepEqual(replay.planes, host.view.planes);
});
test('the daily cursor survives leap day, quiet periods and bounded retirement for 800 days', () => {
  const s = tower.fresh();
  tower.activate(s);
  for (let d = 1; d <= 800; d++) {
    const [p] = Object.values(s.planes);
    assert.equal(p.id, 'D' + d + '_D0_test');
    assert.equal(p.callsign, 'UAL 1243');
    assert.equal(s.schedule.length, 1);
    assert.equal(s.queue.length, 0);
    if (d === 60) {
      tower.step(s, 60);
      assert.equal(s.scheduleDate, '2028-02-29');
    }
    p.phase = 'parked';
    tower.step(s, d * 86400 - s.t - 3601);
    assert.equal(Object.keys(s.planes).length, 0);
    assert.equal(s.schedule.length, 0);
    assert.equal(s.finished, false);
    tower.step(s, 3601);
  }
  assert.equal(s.total, 801);
  assert.equal(tower.mission.assignments.size, 1);
  assert.equal(s.t, 800 * 86400);
  assert(s.events.length <= 513);
  assert(s.continuous.offset >= 289);
  assert.equal(tower.fresh().total, 1);
});
test('live radio accepts the repeated identity only in the recorded continuous scope', () => {
  const radio = radioRegistry(radioManifests(registry));
  const cue = {
    id: 'D2_D0_test',
    scenario: tower.mission.id,
    rwy: '09',
    radio: 'visual',
  };
  assert.match(
    towerVocabulary(radio.get(cue.scenario), encodeRoster([cue.id])),
    /United/i,
  );
  assert.match(pilotCue(cue, radio).text, /United/i);
  for (const scenario of [
    'lake',
    'lake@0+1',
    'lake@live1440',
    'lake@live01',
    'unknown@live0',
  ])
    assert.equal(pilotCue({ ...cue, scenario }, radio), null);
  for (const id of [flight.id, 'D01_D0_test', 'D2_unknown'])
    assert.equal(pilotCue({ ...cue, id }, radio), null);
  assert.throws(() => buildContinuous(lake, -1));
});
test('SFO crosses midnight with the correct daily taxi routes and callsigns', () => {
  const live = session('sfoSchedule@live1439');
  const host = createShiftHost(live, 'combined');
  host.start();
  assert.equal(host.quietTime, 'next');
  host.advance(60);
  assert.equal(host.view.scheduleDate, '2026-10-01');
  const [id, rwy, due] = host.view.queue[0];
  host.advance(due - host.view.t + 0.1);
  const p = host.view.planes[id];
  assert.equal(p.phase, 'gate');
  assert.equal(live.mission.assignments.get(id), rwy);
  assert(live.previewTaxi(id));
  assert(live.mission.groundRadio.has(id));
  assert.equal(p.callsign, live.mission.fleet[id].callsign);
  assert(host.view.schedule.length < 100);
});

test('a full day at 20 Hz retires a real departure, preserves its score and admits tomorrow’s callsign once', () => {
  const source = defineScenario({
    ...sampleDefinition,
    recordedSchedule: {
      presets: [],
      timeZoneLabel: 'Local',
      flights: [{ ...sampleDefinition.traffic[1], second: 20 }],
    },
  });
  const daily = createSessions(register([source]))('lake@live0');
  const host = createShiftHost(daily, 'ground');
  const ground = host.connect('ground', 'local');
  host.start();
  const [old] = Object.values(host.view.planes);
  assert.equal(
    ground.send({ transcript: 'United seventy seven monitor tower' }).sequence,
    1,
  );
  host.advance(86400);
  const s = host.view;
  assert.equal(host.tick, 1728000);
  assert.equal(s.scheduleDate, '2026-01-02');
  assert.equal(s.t, 86400);
  assert.equal(s.recording.cadence.length, 1);
  assert.equal(s.moved, 1);
  assert.equal(s.score, 100);
  assert.equal(s.total, 2);
  assert.equal(s.schedule.length, 1);
  assert.equal(Object.keys(s.planes).length, 1);
  const [today] = Object.values(s.planes);
  assert.notEqual(today.id, old.id);
  assert.equal(today.callsign, old.callsign);
  assert.equal(today.phase, 'holding');
  assert(ground.send({ id: old.id, intent: { action: 'monitorTower' } }).error);
  assert.equal(
    ground.send({ transcript: 'United seventy seven monitor tower' }).sequence,
    2,
  );
  assert.equal(s.moved, 2);
});
