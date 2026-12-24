import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranscript } from '../../radio/scheduling/transcript.ts';
import { createRadioStats } from '../../radio/scheduling/stats.ts';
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
  assert.match(text, /Airport data SFO · [a-f\d]{8}/);
  assert.match(text, /Scenario data sfoSchedule@759\+1 · [a-f\d]{8}/);
  const otherWindow = createShiftHost(session('sfoSchedule@760+1'), 'ground');
  const other = shiftLog(otherWindow, []).text;
  assert.equal(
    text.match(/Airport data .+/)?.[0],
    other.match(/Airport data .+/)?.[0],
  );
  assert.notEqual(
    text.match(/Scenario data .+ · (.+)/)?.[1],
    other.match(/Scenario data .+ · (.+)/)?.[1],
  );
  assert.ok(
    text.includes('00:00 [ground] UAL 1506 (' + entry.id + ') · Ready.'),
  );
});

test('export distinguishes missing text, provider failure, and an interrupted pilot reply', () => {
  const stats = createRadioStats();
  const timing = {
    releasedAt: 100,
    uploadAt: 120,
    firstTextAt: 300,
    finalAt: 350,
  };
  stats.transcription({ state: 'started' }, 20);
  stats.transcription(
    { state: 'failed', reason: 'empty_transcription', partial: false },
    21,
  );
  stats.transcription({ state: 'started' }, 30);
  stats.transcription(
    { state: 'final', transport: 'upload', partial: true, timing },
    31,
  );
  stats.duringTurn(stats.takeTurn('test transmission'), () => {
    stats.voiceOutcome({ dialogue: {} });
    const { record, turn } = stats.delivery({ at: 31, kind: 'dialogue' }, true);
    Object.assign(record, { state: 'completed', reason: 'instruction' });
    stats.duringTurn(turn, () =>
      stats.voiceOutcome({ error: 'Stale radio reply.' }, 'hold position'),
    );
  });
  const { record: missed } = stats.delivery(
    { at: 46, kind: 'dialogue' },
    false,
  );
  Object.assign(missed, { state: 'unavailable', reason: 'provider_timeout' });
  const { record: interrupted } = stats.delivery(
    { at: 47, kind: 'takeoff' },
    false,
  );
  Object.assign(interrupted, {
    state: 'interrupted',
    reason: 'push_to_talk',
    heard: true,
  });
  stats.timing(750);
  stats.timing(1630);
  const host = createShiftHost(session('sfoPacific'), 'tower');
  const { text } = shiftLog(host, [], stats.export());
  const exported = JSON.parse(
    /Radio diagnostics \(JSON\)\n([^\n]+)/.exec(text)![1],
  );
  assert.deepEqual(exported.keyUpToPlaybackMs, {
    samples: 2,
    p50: 750,
    p95: 1630,
  });
  assert.equal(exported.turns[0].captureReason, 'empty_transcription');
  assert.equal(exported.turns[1].transcript, 'test transmission');
  assert.equal(exported.turns[1].proposal, 'hold position');
  assert.equal(exported.turns[1].outcome, 'proposal_rejected');
  assert.equal(exported.turns[1].keyUpToFinalMs, 250);
  assert.equal(exported.turns[1].deliveries[0].reason, 'instruction');
  assert.deepEqual(
    exported.deliveryIssues.map(({ reason }) => reason),
    ['provider_timeout', 'push_to_talk'],
  );
  assert.equal(
    JSON.parse(text.trimEnd().split('\n').at(-1)!).mode,
    'sfoPacific',
  );
});

test('a recovered pilot check-in remains visible in delivery diagnostics', () => {
  const stats = createRadioStats();
  const { record, onRetry } = stats.delivery(
    { at: 749, id: 'flight', kind: 'departureCheckIn' },
    false,
  );
  onRetry(1);
  record.heard = true;
  record.state = 'completed';
  const { deliveryIssues } = stats.export();
  assert.deepEqual(deliveryIssues, [
    {
      at: 749,
      id: 'flight',
      kind: 'departureCheckIn',
      heard: true,
      state: 'completed',
      retries: 1,
    },
  ]);
});
