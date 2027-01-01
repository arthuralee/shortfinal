import { test } from 'node:test';
import assert from 'node:assert/strict';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import type {
  Aircraft,
  CommandIntent,
  ControlMode,
} from '../../simulation/types.ts';

type Case = {
  scenario: string;
  time: number;
  seat: 'tower' | 'ground';
  id: string;
  intent: CommandIntent;
  spoken: string;
  invalid: string;
  reply: RegExp;
  proposal?: { transcript: string; correct: string; substitution: string };
  pending(p: Aircraft): void;
  executed(p: Aircraft): void;
};
function lifecycle(c: Case, modes: ControlMode[] = [c.seat, 'combined']) {
  for (const mode of modes) {
    test(
      c.scenario +
        ' ' +
        mode +
        ' ' +
        c.seat +
        ' ' +
        ('action' in c.intent ? c.intent.action : 'surface') +
        ' clearance has the same outcome through every input',
      () => {
        const tower = session(c.scenario);
        function run(channel: 'click' | 'voice' | 'proposal') {
          const host = createShiftHost(tower, mode, () => true, 7);
          const seat = host.connect(c.seat, 'tester');
          host.start();
          host.advance(c.time);
          const state = host.view;
          const plane = state.planes[c.id];
          const initial = structuredClone(plane);
          const attempt = seat.send({ transcript: c.invalid });
          assert.ok(attempt.error || attempt.resolveInstruction);
          assert.equal(host.playerCommands, 0);
          if (c.proposal) {
            const rejected = seat.send({
              transcript: c.proposal.transcript,
            }).resolveInstruction;
            assert(rejected);
            assert(rejected(c.proposal.substitution).error);
          }
          assert.equal(host.playerCommands, 0);
          assert.deepEqual(plane, initial);
          const count = state.events.length;
          if (channel === 'proposal') {
            const offer = seat.send({
              transcript: c.proposal!.transcript,
            }).resolveInstruction;
            assert(offer);
            assert.equal(offer(c.proposal!.correct).sequence, 1);
            assert(offer(c.proposal!.correct).error);
          } else {
            const result = seat.send(
              channel === 'voice'
                ? { transcript: c.spoken }
                : { id: c.id, intent: c.intent },
            );
            assert.equal(result.sequence, 1, result.error);
          }
          const accepted = state.recording.commands;
          assert.equal(accepted.length, 1);
          assert.deepEqual(
            JSON.parse(JSON.stringify(accepted[0].intent)),
            c.intent,
          );
          const replies = state.events
            .slice(count)
            .filter((e) => e.id === c.id && e.kind === 'clearance');
          assert.equal(replies.length, 1);
          assert.match(replies[0].text!, c.reply);
          assert.equal(replies[0].t, state.t);
          host.advance(2);
          c.pending(plane);
          assert.equal(accepted[0].readbackTick, null);
          host.finishReadback(replies[0]);
          host.finishReadback(replies[0]);
          host.advance(6);
          c.executed(plane);
          assert.ok(Math.hypot(initial.x - plane.x, initial.z - plane.z) > 1);
          assert.equal(host.playerCommands, 1);
          assert.deepEqual(
            replayShift(tower, state.recording).planes,
            state.planes,
          );
          return plane;
        }
        const clicked = run('click');
        assert.deepEqual(run('voice'), clicked);
        if (c.proposal) assert.deepEqual(run('proposal'), clicked);
      },
    );
  }
}
lifecycle({
  scenario: 'sfoPacific',
  time: 0,
  seat: 'tower',
  id: 'SINGAPORE 32',
  intent: { action: 'land', runway: '28R' },
  spoken: 'Singapore thirty two runway two eight right cleared to land',
  invalid: 'Singapore thirty two runway two eight left cleared to land',
  reply: /cleared to land/i,
  pending: (p) => assert.equal(p.clear, null),
  executed: (p) => assert.equal(p.clear, 'land'),
});
lifecycle(
  {
    scenario: 'sfoSchedule@shift-peak',
    time: 15,
    seat: 'tower',
    id: 'SFO-46155209',
    intent: { action: 'land', runway: '28L' },
    spoken:
      'American twenty three zero nine, good day San Francisco Tower runway two eight left cleared to land.',
    invalid:
      'American twenty three zero nine, good day Lake Tower runway two eight left cleared to land.',
    reply: /two eight left, cleared to land/i,
    proposal: {
      transcript:
        'American twenty three zero nine, good day San Francisco Tower runway two eight left you are cleared to land.',
      correct: 'runway 28L cleared to land',
      substitution: 'runway 28R cleared to land',
    },
    pending: (p) => assert.equal(p.clear, null),
    executed: (p) => assert.equal(p.clear, 'land'),
  },
  ['tower'],
);
lifecycle(
  {
    scenario: 'sfoSchedule@shift-peak',
    time: 327,
    seat: 'tower',
    id: 'SFO-46155156',
    intent: { action: 'takeoff', runway: '01L', pace: 'immediate' },
    spoken:
      'United six four three without delay, runway zero one left, cleared for takeoff.',
    invalid:
      'United six four three without delay runway zero one right cleared for takeoff.',
    reply: /zero one left, cleared for immediate takeoff/i,
    proposal: {
      transcript:
        'United six four three without delay, runway zero one left, you are cleared for takeoff.',
      correct: 'runway 01L cleared for immediate takeoff',
      substitution: 'runway 01L cleared for takeoff',
    },
    pending: (p) => assert.equal(p.clear, null),
    executed: (p) => assert.equal(p.clear, 'takeoff'),
  },
  ['tower'],
);
lifecycle(
  {
    scenario: 'sfoSchedule@810+30',
    time: 296,
    seat: 'tower',
    id: 'SFO-46156346',
    intent: { action: 'takeoff', runway: '01L' },
    spoken:
      'American ten twenty-two caution wake turbulence departure on the parallel runway zero one left cleared for takeoff.',
    invalid:
      'American ten twenty-two caution wake turbulence departure on the parallel runway zero one right cleared for takeoff.',
    reply: /zero one left cleared for takeoff, American ten twenty two/i,
    proposal: {
      transcript:
        'American ten twenty-two, caution wake turbulence, departure on the parallel, runway zero one left, you are cleared for takeoff.',
      correct: 'runway 01L cleared for takeoff',
      substitution: 'runway 01R cleared for takeoff',
    },
    pending: (p) => assert.equal(p.clear, null),
    executed: (p) => assert.equal(p.clear, 'takeoff'),
  },
  ['tower'],
);
lifecycle(
  {
    scenario: 'sfoSchedule@819+30',
    time: 205,
    seat: 'tower',
    id: 'SFO-46156487',
    intent: {
      actions: [
        { action: 'cross', runway: '01L' },
        { action: 'hold', runway: '01R' },
      ],
    },
    spoken:
      'United nine zero one Heavy, cross runway one left only, hold short runway one right.',
    invalid: 'United 901 cross 1L only, hold short 28L',
    reply:
      /Cross zero one left, hold short zero one right, United nine zero one\./,
    pending: (p) => assert.equal(p.phase, 'holdingCross'),
    executed: (p) => assert.equal(p.crossingRunway, '01L'),
  },
  ['tower'],
);
lifecycle({
  scenario: 'sfoSchedule@810+30',
  time: 119,
  seat: 'ground',
  id: 'SFO-46156409',
  intent: { action: 'taxi', destination: 'A A1' },
  spoken:
    'Delta nine seventy seven, good day San Francisco Ground runway zero one right taxi via Alpha Alpha one',
  invalid: 'Delta nine seventy seven taxi via',
  reply: /taxi .*alfa alfa one/i,
  proposal: {
    transcript:
      'Delta nine seventy-seven, good day San Francisco Ground, i would like you to taxi to runway zero one right via Alpha, Alpha one',
    correct: 'taxi to runway 01R via A A1',
    substitution: 'taxi to runway 01R via A',
  },
  pending: (p) => assert.equal(p.groundRequest, 'taxi'),
  executed: (p) => assert.equal(p.taxiRoute, 'A A1'),
});
