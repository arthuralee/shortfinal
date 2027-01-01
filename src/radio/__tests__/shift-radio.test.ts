import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRadioStats } from '../scheduling/stats.ts';
import { createTranscript } from '../scheduling/transcript.ts';
import { radioPriority } from '../scheduling/priority.ts';
import { session } from '../../session/registry.ts';

test('the shift keeps call order while log delivery follows speech or a single fallback', () => {
  const shown = [];
  const transcript = createTranscript((entry, fallback) =>
    shown.push([entry.text, fallback]),
  );
  const pilot = transcript.reserve({ kind: 'clearance', text: 'Cleared.' });
  const other = transcript.reserve({ kind: 'request', text: 'Holding.' });
  assert.deepEqual(shown, []);
  other(true);
  assert.deepEqual(
    transcript.entries.map((e) => e.text),
    ['', 'Holding.'],
  );
  pilot();
  pilot(true);
  other();
  assert.deepEqual(shown, [
    ['Holding.', true],
    ['Cleared.', false],
  ]);
  assert.deepEqual(
    transcript.entries.map((e) => e.text),
    ['Cleared.', 'Holding.'],
  );
});

test('dialogue fallback preserves returned text and never invents a pilot reply', () => {
  const transcript = createTranscript(() => {});
  const event = { kind: 'reply', radio: 'dialogue', text: '' };
  const reply = transcript.reserve(event);
  reply(true, 'Standing by.');
  reply(false, 'Duplicate');
  transcript.reserve(event)(true);
  assert.equal(event.text, '');
  assert.equal(transcript.entries[0].text, 'Standing by.');
  assert.equal(transcript.entries[1].kind, 'radio-error');
  assert.equal(transcript.entries[1].radio, undefined);
});

test('safety calls outrank operational audio and routine check-ins', () => {
  const id = 'plane';
  assert.equal(
    radioPriority({ scenario: 'sfoPacific', id, action: 'around' }),
    'urgent',
  );
  assert.equal(
    radioPriority({ scenario: 'sfoPacific', id, radio: 'unableExit' }),
    'urgent',
  );
  assert.equal(
    radioPriority({ scenario: 'sfoPacific', id, radio: 'goAround' }),
    'urgent',
  );
  assert.equal(
    radioPriority({ scenario: 'sfoPacific', id, radio: 'visual' }),
    'routine',
  );
  assert.equal(
    radioPriority({ scenario: 'sfoPacific', id, radio: 'requestCross' }),
    'normal',
  );
});

test('capture timing stays with the individual transmission, including a failed attempt', () => {
  const stats = createRadioStats();
  stats.transcription({ state: 'started' }, 1);
  stats.add('capture_held_ms', 1040);
  stats.add('capture_live_ms', 950);
  stats.add('capture_live_quiet');
  stats.transcription(
    { state: 'failed', partial: false, reason: 'empty_transcription' },
    2,
  );
  stats.add('capture_live_ms', 100);
  stats.transcription({ state: 'started' }, 3);
  stats.add('capture_initial_quiet_ms', 0);
  stats.add('capture_live_ms', 1400);
  stats.add('capture_held_ms', 1410);
  stats.takeTurn('United 42');
  const [first, second] = stats.export().turns;
  assert.deepEqual(
    [first.heldMs, first.liveAudioMs, first.initialQuietMs, first.liveQuiet],
    [1040, 950, undefined, true],
  );
  assert.deepEqual(
    [
      second.heldMs,
      second.liveAudioMs,
      second.initialQuietMs,
      second.liveQuiet,
    ],
    [1410, 1400, 0, undefined],
  );
});

test('debrief latency uses nearest ranks and cost uses only unpaused real time', () => {
  const stats = createRadioStats(0);
  stats.pause(true, 900_000);
  stats.pause(true, 1_000_000);
  stats.pause(false, 2_000_000);
  stats.pause(true, 2_900_000);
  for (let i = 20; i > 0; i--) stats.timing(i * 100);
  stats.add('estimatedUsd', 0.75);
  stats.add('synthesis', 2);
  stats.add('transcription');
  stats.add('estimatedUsd', NaN);
  const { attempts, hours, hourly, estimate, p50, p95, commands } =
    stats.summary(2);
  assert.deepEqual(
    { attempts, hours, hourly, estimate, p50, p95, commands },
    {
      attempts: 3,
      hours: 0.5,
      hourly: 1.5,
      estimate: 0.75,
      p50: 1000,
      p95: 1900,
      commands: 2,
    },
  );
  stats.add('radio_request');
  assert.equal(stats.summary(2).estimate, null);
  stats.add('radio_response');
  assert.equal(stats.summary(2).estimate, 0.75);
  stats.add('unpricedAttempts');
  assert.equal(stats.summary(2).estimate, null);
  assert.equal(stats.summary(2).hourly, null);
});

test('partial clearance preview never reads schedules or changes aircraft, events or replay', () => {
  const tower = session('sfoPacific');
  const s = tower.fresh();
  tower.activate(s);
  const before = structuredClone(s);
  const preview = new Proxy(s, {
    get(target, name, receiver) {
      if (['schedule', 'queue', 'recording', 'events'].includes(String(name)))
        assert.fail('Preview read ' + String(name));
      return Reflect.get(target, name, receiver);
    },
  });
  const text = 'Singapore thirty two, runway two eight right, cleared to land';
  assert.equal(tower.previewReadback(preview, 'Singapore thirty'), undefined);
  const expected = tower.previewReadback(preview, text);
  assert.equal(expected?.radio, 'land');
  assert.deepEqual(s, before);
  assert.equal(tower.transmit(s, text).error, undefined);
  assert.deepEqual(s.events.at(-1), expected);
  assert.equal(s.recording.commands.length, 1);
});
