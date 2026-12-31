import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const lake = createTower(defineScenario(sampleDefinition));
const takeoff = 'runway 09 cleared for takeoff';
const traffic = 'traffic is a United 737 on a six-mile final';
const wake = 'caution wake turbulence, heavy Airbus departing the parallel';
const wind = 'wind two seven zero at twelve gusting twenty';

function start() {
  const host = createShiftHost(lake, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  return { host, seat };
}

for (const [transcript, quotes] of [
  [
    'United 77 traffic is a Delta 737 departing the parallel runway, runway 09 cleared for takeoff',
    ['traffic is a Delta 737 departing the parallel runway'],
  ],
  [
    'United 77 runway zero nine cleared for takeoff debris reported near the far end',
    ['debris reported near the far end'],
  ],
  [`United 77 Lake Tower, ${traffic}, ${takeoff}, ${wake}.`, [traffic, wake]],
  [`United 77 runway zero nine ${wind} cleared for takeoff`, [wind]],
  [
    `${takeoff}, caution birds reported off the departure end, United 77.`,
    ['caution birds reported off the departure end'],
  ],
] as const) {
  test(
    'Tower verifies the original command and reads back only the clearance: ' +
      transcript,
    () => {
      const { host, seat } = start();
      const expected = host.preview('United 77 ' + takeoff);
      assert.equal(expected?.radio, 'takeoff');
      assert.equal(host.preview(transcript), undefined);
      const { resolveInstruction } = seat.send({ transcript });
      assert.ok(resolveInstruction);
      assert.equal(host.playerCommands, 0);
      assert.equal(resolveInstruction(takeoff, [...quotes]).sequence, 1);
      assert.ok(resolveInstruction(takeoff, [...quotes]).error);
      const reply = host.view.events.at(-1)!;
      assert.deepEqual(reply, expected);
      assert.equal(host.view.events.at(-2)?.text, 'YOU · ' + transcript);
      host.advance(2);
      const plane = host.view.planes['UAL 77'];
      assert.equal(plane.clear, null);
      host.finishReadback(reply);
      host.advance(6);
      assert.equal(plane.clear, 'takeoff');
      assert.equal(host.playerCommands, 1);
      assert.deepEqual(
        replayShift(lake, host.view.recording).planes,
        host.view.planes,
      );
    },
  );
}

test('a model cannot hide operational words, ambiguity, an address or a second clearance inside a warning', () => {
  const { host, seat } = start();
  const before = structuredClone(host.view.planes);
  for (const tail of [
    'if able',
    'after the landing traffic',
    'unless otherwise advised',
    'until further notice',
    'do not depart',
    'negative',
    'cancel takeoff clearance',
    'maintain runway heading',
    'turn left heading two seven zero',
    'keep your speed up',
    'expedite',
    'line up and wait',
    'cross runway 27',
    'or continue approach',
    'contact departure',
    'monitor tower',
    'hold short of Bravo',
    'confirm',
    'say again',
    'United 1243',
    'American fifteen oh six',
    'United 737',
    'Delta 737',
    'a heading 370',
    'turn on Delta',
    'another call on 122.8',
    'expect an immediate departure',
    'discontinue approach',
    'frequency 123.45',
    'departure on runway 27',
    'cleared to land',
    'go around',
    'only on my mark',
    'wait for my call',
    'disregard last transmission',
    'follow the heavy',
    'can you accept that?',
  ]) {
    const quote = 'caution birds near midfield ' + tail;
    const transcript = 'United 77 ' + takeoff + ' ' + quote;
    const result = seat.send({ transcript });
    const outcome = result.resolveInstruction?.(takeoff, [quote]) ?? result;
    assert.ok(outcome.error, transcript);
    assert.equal(host.playerCommands, 0);
  }
  assert.deepEqual(host.view.planes, before);
});

test('quoted material must occur once in order, outside the operational facts', () => {
  const { host, seat } = start();
  const words = traffic + ' ' + takeoff + ' ' + wake;
  const cases: [string, string[], string?][] = [
    [words, [wake, traffic]],
    [words, [traffic, traffic, wake]],
    [words, [traffic]],
    [words, [traffic, wake + ' overhead']],
    [words, [traffic, wake], 'runway 09 line up and wait'],
    [words, [traffic, wake], 'runway 27 cleared for takeoff'],
    [traffic + ' ' + traffic + ' ' + takeoff, [traffic]],
    ['runway zero ' + wake + ' nine cleared for takeoff', [wake]],
    ['runway 09 cleared ' + wake + ' for takeoff', [wake]],
    ['cleared for takeoff ' + traffic + ' runway 09', [traffic]],
    ['cleared for takeoff ' + wake, [wake]],
    ['expect ' + takeoff + ' ' + wake, ['expect', wake]],
    [traffic + ' ' + takeoff + ' when ready', [traffic]],
  ];
  for (const [body, quotes, proposal] of cases) {
    const result = seat.send({ transcript: 'United 77 ' + body });
    assert.ok(
      (result.resolveInstruction?.(proposal ?? takeoff, quotes) ?? result)
        .error,
      body,
    );
    assert.equal(host.playerCommands, 0);
  }
});

test('Tower preserves an explicit final hold through advisory fallback and rejects stale or incomplete proposals', () => {
  const host = createShiftHost(session('sfoSchedule@810+30'));
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(542);
  const quote = 'caution birds reported near midfield';
  const transcript =
    'United 901, ' +
    quote +
    ', you may cross runway 01L then cross runway 01R but stop short of runway 28L';
  const offer = () => seat.send({ transcript }).resolveInstruction!;
  const both = 'cross runway 01L then cross runway 01R';
  const full = both + ' hold short runway 28L';
  const stale = offer();
  assert.ok(offer()(both, [quote]).error);
  assert.ok(stale(full, [quote]).error);
  assert.equal(host.playerCommands, 0);
  assert.equal(offer()(full, [quote]).sequence, 1);
  assert.equal(host.view.events.at(-1)?.radio, 'crossSequence');
});
