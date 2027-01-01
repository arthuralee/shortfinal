import { dialogueRequest } from '../../server/radio-cue.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  lakeTaxi,
  northHold,
  southHold,
} from '../../certification/fixtures/lake-taxi.ts';
import { replayShift } from '../replay/recording.ts';
import { quietTimeOption } from '../../session/quiet-time.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { superseded } from '../../radio/scheduling/frequency.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';

const lake = lakeTaxi(
  [[90, -300], northHold],
  [[90, -700], southHold],
  false,
  false,
);
test('a crew still doing checks declines lineup and takeoff by voice, then reports ready exactly once', () => {
  const s = lake.fresh('tower', 35);
  lake.activate(s);
  const p = s.planes.alpha;
  while (s.t < 60 && p.phase !== 'holding') lake.step(s, 0.25);
  assert.ok(p.readyAt && p.readyAt > s.t);
  const checkIn = s.events.find(
    (e) => e.id === p.id && e.radio === 'departureCheckIn',
  )!;
  assert.match(checkIn.text, /holding short/i);
  assert.equal(
    s.events.some((e) => e.radio === 'needTime'),
    false,
  );
  assert.deepEqual(lake.available(p), ['lineup', 'takeoff', 'hold']);
  assert.ok(
    lake.transmit(s, 'United one runway two seven line up and wait').error,
  );
  assert.equal(p.willCallReady, undefined);
  const x = p.x,
    z = p.z;
  const clearance = 'United one runway zero nine cleared for takeoff';
  for (const line of [
    'United one runway zero nine line up and wait',
    clearance,
  ]) {
    const before = structuredClone(s);
    assert.equal(lake.previewReadback(s, line), undefined);
    assert.deepEqual(s, before);
    assert.match(lake.transmit(s, line).error!, /checks/);
    assert.equal(s.events.at(-1)!.radio, 'needTime');
  }
  const wait = s.events.find((e) => e.radio === 'needTime')!;
  assert.equal(wait.kind, 'reply');
  assert.match(wait.text, /Unable, we'll call you ready, United/i);
  assert.equal(
    superseded(readbackCue(s.mode, checkIn), readbackCue(s.mode, wait)),
    'answered',
  );
  assert.equal(s.recording.readyPromises?.length, 1);
  assert.ok(lake.currentReport(s, wait));
  assert.deepEqual(lake.available(p), ['hold']);
  assert.deepEqual(replayShift(lake, s.recording).planes, s.planes);
  assert.equal(s.recording.commands.length, 0);
  assert.ok(lake.transmit(s, 'United one hold short runway zero nine').text);
  while (s.t < 120) lake.step(s, 0.25);
  assert.equal(p.readyAt, undefined);
  assert.deepEqual([p.x, p.z], [x, z]);
  assert.equal(p.phase, 'holding');
  assert.equal(lake.currentReport(s, wait), false);
  const ready = s.events.filter((e) => e.radio === 'checksComplete');
  assert.equal(ready.length, 1);
  assert.ok(lake.currentReport(s, ready[0]));
  assert.equal(
    superseded(readbackCue(s.mode, wait), readbackCue(s.mode, ready[0])),
    'answered',
  );
  assert.ok(lake.transmit(s, clearance).text);
  assert.equal(lake.currentReport(s, ready[0]), false);
  while (s.t < 200) lake.step(s, 0.25);
  assert.equal(p.phase, 'airborne');
  assert.deepEqual(replayShift(lake, s.recording).planes, s.planes);
});

test('simulated Tower waits through checks after a Ground handoff, combined Tower stays manual', () => {
  for (const mode of ['ground', 'combined'] as const) {
    const s = lake.fresh(mode, 35);
    lake.activate(s);
    const p = s.planes.alpha;
    assert.ok(lake.issue(s, p.id, { action: 'taxi' }).text);
    while (s.t < 60 && p.phase !== 'holding') lake.step(s, 0.25);
    assert.ok(p.readyAt);
    assert.ok(lake.issue(s, p.id, { action: 'contactTower' }).text);
    assert.equal(s.events.at(-1)?.radio, 'departureCheckIn');
    while (s.t < p.readyAt!) lake.step(s, 0.25);
    assert.equal(p.phase, 'holding');
    lake.step(s, 1);
    assert.equal(p.phase, mode === 'ground' ? 'turning' : 'holding');
    assert.equal(s.recording.commands.length, 2);
    assert.equal(
      s.events.some(
        (e) => e.radio === 'needTime' || e.radio === 'checksComplete',
      ),
      false,
    );
    assert.deepEqual(replayShift(lake, s.recording), s);
  }
});

test('a short SFO shift can advance to the ready call without skipping takeoff', () => {
  const tower = session('sfoSchedule@813+1');
  const host = createShiftHost(tower, 'tower', undefined, 24);
  host.start();
  const s = host.view;
  const id = s.schedule.find((f) => f.flight === 'DAL977')!.id;
  while (s.t < 300 && s.planes[id]?.phase !== 'holding') host.advance(1);
  const p = s.planes[id];
  assert.ok(p.readyAt, JSON.stringify([s.t, p.id, p.phase]));
  assert.equal(quietTimeOption(tower, host.snapshot().state), undefined);
  const seat = host.connect('tower', 'local');
  const lineup = tower
    .actionOptions(p)
    .find((o) => 'action' in o && o.action === 'lineup');
  assert.ok(lineup);
  const response = seat.send({ id, intent: lineup });
  assert.match(response.error!, /checks/);
  assert.ok(response.pilotRefusal);
  assert.equal(response.sequence, undefined);
  assert.equal(s.events.at(-1)?.radio, 'needTime');
  assert.equal(p.willCallReady, true);
  assert.equal(quietTimeOption(tower, host.snapshot().state), 'next');
  host.advance(61);
  assert.equal(quietTimeOption(tower, host.snapshot().state), undefined);
  assert.equal(s.events.filter((e) => e.radio === 'checksComplete').length, 1);
});

test('Tower can ask about readiness and a late interpretation cannot use the new checklist status', () => {
  const tower = session('sfoSchedule@813+1');
  const host = createShiftHost(tower, 'tower', undefined, 24);
  const seat = host.connect('tower', 'local');
  host.start();
  const id = host.view.schedule.find((f) => f.flight === 'DAL977')!.id;
  while (host.view.t < 300 && host.view.planes[id]?.phase !== 'holding')
    host.advance(1);
  const p = host.view.planes[id];
  assert.ok(p.readyAt);
  const send = (text: string) =>
    seat.send({ transcript: 'Delta nine seventy seven ' + text });
  assert.match(
    send('are you ready for departure?').text!,
    /we'll call you ready/,
  );
  host.advance(p.readyAt - host.view.t - 2);
  const pending = send('you are cleared for takeoff on runway zero one right');
  assert.equal(pending.dialogue?.situation.readyForDeparture, false);
  const cue = { id, scenario: host.mission.id, dialogue: pending.dialogue };
  assert.equal(dialogueRequest(cue)?.context.readyForDeparture, false);
  assert.equal(
    dialogueRequest({
      ...cue,
      dialogue: {
        ...pending.dialogue,
        situation: {
          ...pending.dialogue?.situation,
          readyForDeparture: 'true',
        },
      },
    }),
    null,
  );
  host.advance(3);
  assert.match(
    pending.resolveInstruction!('runway 01R cleared for takeoff').error!,
    /Stale/,
  );
  assert.match(send('are you ready to go?').text!, /ready for departure/);
  assert.match(send('ready for takeoff?').text!, /ready for departure/);
  assert.equal(p.phase, 'holding');
  assert.equal(host.playerCommands, 0);
});

test('a crew monitoring Tower only calls ready if prompted while still doing checks', () => {
  for (const ask of [false, true]) {
    const s = lake.fresh('combined', 35);
    lake.activate(s);
    const p = s.planes.alpha;
    assert.ok(lake.issue(s, p.id, { action: 'taxi' }).text);
    while (s.t < 60 && p.phase !== 'holding') lake.step(s, 0.25);
    assert.ok(p.readyAt);
    assert.ok(lake.issue(s, p.id, { action: 'monitorTower' }).text);
    const start = s.events.length;
    if (ask)
      assert.match(
        lake.transmit(s, 'United one are you ready for departure?').text!,
        /call you ready/,
      );
    while (s.t < 180) lake.step(s, 0.25);
    assert.deepEqual(
      s.events
        .slice(start)
        .filter((e) => e.id === p.id && e.radio)
        .map((e) => e.radio),
      ask ? ['needTime', 'checksComplete'] : [],
    );
    assert.equal(p.phase, 'holding');
    assert.deepEqual(replayShift(lake, s.recording).planes, s.planes);
    assert.ok(
      lake.transmit(s, 'United one runway zero nine line up and wait').text,
    );
  }
});
