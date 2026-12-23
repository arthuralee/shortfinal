import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranscript } from '../../radio/scheduling/transcript.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { shiftLog } from '../shift-log.ts';

test('full shift export retains rejected calls beyond the live log limit and replays accepted commands', () => {
  const tower = session('sfoPacific');
  const host = createShiftHost(tower, 'combined');
  const seat = host.connect('tower', 'local-actor-never-export');
  host.start();
  const transcript = createTranscript(() => {});
  const rejected = 'Singapore 33, runway 28R cleared to land.';
  assert.ok(seat.send({ transcript: rejected }).error);
  host.advance(1);
  assert.ok(
    seat.send({ transcript: 'Singapore thirty two runway 28R cleared to land' })
      .text,
  );
  for (const event of host.view.events) transcript.log(event);
  for (let i = 0; i < 70; i++)
    transcript.log({ kind: 'info', text: 'Event ' + i, t: host.view.t });
  const pending = transcript.reserve({
    kind: 'reply',
    radio: 'dialogue',
    frequency: 'ground',
    id: 'UNITED 234',
    text: '',
    t: host.view.t,
  });
  const canceled = transcript.reserve({ kind: 'reply', text: 'canceled' });
  canceled.cancel();
  transcript.log({
    kind: 'radio-error',
    text: 'No transmission heard.',
    t: host.view.t,
  });
  assert.match(shiftLog(host, transcript.entries).text, /\[Reply pending\]/);
  pending(false, 'Ground, ready for taxi.');
  const before = structuredClone(host.view);
  const { text, name } = shiftLog(host, transcript.entries);
  assert.deepEqual(host.view, before);
  assert.match(name, /sfoPacific-combined-1s\.txt$/);
  assert.ok(text.includes('[tower] You · ' + rejected));
  assert.match(text, /full callsign/i);
  assert.match(
    text,
    /Event 69[\s\S]+\[ground\] UNITED 234 · Ground, ready for taxi\.[\s\S]+Radio · No transmission heard\./,
  );
  assert.doesNotMatch(text, /local-actor-never-export|canceled|Reply pending/);
  const recording = JSON.parse(text.trimEnd().split('\n').at(-1)!);
  assert.equal(recording.commands.length, 1);
  assert.deepEqual(replayShift(tower, recording).planes, host.view.planes);
});

test('a new shift downloads its own window, with no previous calls or stale timer', () => {
  const tower = session('sfoSchedule@759+1');
  const host = createShiftHost(tower, 'ground');
  const entry = host.view.schedule.find((f) => f.flight === 'UAL1506')!;
  const { name, text } = shiftLog(host, [
    {
      kind: 'request',
      frequency: 'ground',
      radio: 'groundTaxi',
      id: entry.id,
      t: 0,
      text: 'Ready.',
    },
  ]);
  assert.ok(name.includes('sfoSchedule@759+1-ground-0s'));
  assert.ok(
    text.includes('00:00 [ground] UAL 1506 (' + entry.id + ') · Ready.'),
  );
});
