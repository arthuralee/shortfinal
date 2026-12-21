import { radioManifests } from '../../content/radio-manifest.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerCue } from '../../radio/authorization.ts';
import { pilotCue } from '../../radio/authorization.ts';
import { authorizeCue } from '../../server/voice.ts';
import { missions } from '../../scenarios/missions.ts';
import {
  register,
  resolveScenario,
  scheduleWindowId,
} from '../../scenarios/scenario.ts';
import { createSessions, session } from '../../session/registry.ts';

test('recorded presets scope sessions, controller cues and pilot cues to the same window', () => {
  const recorded = [...missions.values()].filter(
    ({ recordedSchedule }) => recordedSchedule,
  );
  assert(recorded.length);
  for (const mission of recorded) {
    for (const { start, minutes } of mission.recordedSchedule.presets) {
      const scenario = scheduleWindowId(mission.id, start, minutes);
      const tower = session(scenario);
      const shift = tower.fresh();
      assert.equal(shift.mode, scenario);
      assert.deepEqual(tower.mission.scheduleWindow, { start, minutes });
      const arrival = shift.schedule.find(({ arrival }) => arrival);
      if (!arrival) continue;
      const { id, rwy } = arrival;
      assert(authorizeCue({ scenario, id, rwy, radio: 'visual' }));
      assert(
        authorizeCue({ station: 'tower', scenario, id, rwy, action: 'land' }),
      );
    }
  }
});

test('a hyphenated schedule ID works across sessions and scoped radio cues', () => {
  const day = { ...missions.get('sfoSchedule'), id: 'sfo-day' };
  const registry = register([day]);
  const lookup = createSessions(registry);
  const radio = radioRegistry(radioManifests(registry));
  const scenario = scheduleWindowId(day.id, 810, 30);
  const tower = lookup(scenario);
  const shift = tower.fresh();
  assert.equal(shift.mode, 'sfo-day@810+30');
  const { id, rwy } = shift.schedule.find(({ arrival }) => arrival);
  assert(pilotCue({ scenario, id, rwy, radio: 'visual' }, radio));
  assert(
    controllerCue(
      { station: 'tower', scenario, id, rwy, action: 'land' },
      radio,
    ),
  );
  for (const invalid of [
    'sfo-day@0810+30',
    'sfo-day@810+030',
    'sfo-day@810+0',
    'sfo-day@1439+2',
    'sfo-day@810+30@810+30',
  ]) {
    assert.equal(resolveScenario(registry, invalid), undefined);
    assert.throws(() => lookup(invalid), /Unknown scenario/);
    assert.equal(
      pilotCue({ scenario: invalid, id, rwy, radio: 'visual' }, radio),
      null,
    );
  }
});

test('registration reserves schedule window IDs and rejects invalid scenario names', () => {
  const day = missions.get('sfoSchedule');
  for (const id of [
    '',
    'sfo-day@810+30',
    'sfo day',
    'sfo+day',
    '-sfo',
    'sfo--day',
    'sfo\n',
  ])
    assert.throws(() => register([{ ...day, id }]), /Invalid scenario ID/);
});

test('the Practice and recorded shifts start over independently', () => {
  const schedule = session(scheduleWindowId('sfoSchedule', 810, 30));
  const practice = session('sfoPacific');
  for (const tower of [schedule, practice]) {
    const shift = tower.fresh();
    tower.activate(shift);
    tower.step(shift, 0.05);
    assert(shift.t > 0);
    assert(shift.events.length);
  }
  const restartedPractice = practice.fresh();
  const restartedSchedule = schedule.fresh();
  assert.equal(restartedPractice.mode, 'sfoPacific');
  assert.equal(restartedPractice.total, 4);
  assert.equal(restartedSchedule.mode, 'sfoSchedule@810+30');
  assert.equal(restartedSchedule.total, 22);
  assert.equal(restartedPractice.t, 0);
  assert.equal(restartedSchedule.t, 0);
  assert.deepEqual(restartedPractice.events, []);
  assert.deepEqual(restartedSchedule.events, []);
});
