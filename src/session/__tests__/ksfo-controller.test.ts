import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Aircraft, CommandIntent } from '../../simulation/types.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

// Development calls adapted from machine transcripts. Each locator is
// session start (UTC), channel, offset (ms). See ATC-RESEARCH.md.
const practice = session('sfoPacific');
const seed = practice.fresh().planes['SINGAPORE 32'];

function tower(
  source: string,
  callsign: string,
  rwy: string,
  phase: Aircraft['phase'],
  body: string,
  intent?: CommandIntent,
) {
  const text = callsign + ', ' + body;
  test(
    'Tower ' + (intent ? 'accept ' : 'reject ') + source + ' ' + text,
    () => {
      const subject: Aircraft = {
        ...seed,
        id: 'subject',
        callsign,
        phase,
        rwy,
        controller: 'tower',
        arrival: phase !== 'holding',
      };
      const parsed = practice.parse(text, { subject });
      if (intent) assert.deepEqual(parsed, { id: 'subject', ...intent });
      else
        assert.ok(
          parsed.error && !parsed.action && !parsed.actions,
          JSON.stringify(parsed),
        );
    },
  );
}

for (const [offset, call, taxiway, suffix] of [
  ['0298380', 'Delta 902', 'Echo', 'contact ground'],
  ['0576140', 'Southwest 3497', 'Echo', 'contact ground'],
  ['0899460', 'Southwest 2072', 'Echo', 'and contact ground'],
  ['1060980', 'Skywest 5660', 'Echo', 'contact ground'],
  ['1213520', 'United 2199', 'Delta', 'contact ground'],
  ['1264580', 'Frontier 3801', 'Delta', 'hold short runway 28L'],
  ['1718500', 'United 2726', 'Tango', 'and contact ground'],
]) {
  const hold = suffix.startsWith('hold');
  const runway = hold ? '28R' : '28L';
  const source = '2030-tower-' + offset;
  const instruction = ' at ' + taxiway + ', ' + suffix;
  tower(source, call, runway, 'rolling', 'turn left' + instruction, {
    actions: [
      { action: 'exit', exit: taxiway[0] },
      hold ? { action: 'hold', runway: '28L' } : { action: 'handoffGround' },
    ],
  });
  tower(source, call, runway, 'rolling', 'turn right' + instruction);
}

tower(
  '2030-tower-1518180',
  'Porter 671',
  '28R',
  'rolling',
  'at Echo, cross runway 28L and contact ground',
  {
    actions: [
      { action: 'exit', exit: 'E' },
      { action: 'cross', runway: '28L' },
      { action: 'handoffGround' },
    ],
  },
);
tower(
  '2030-tower-0173440',
  'United 1730',
  '01R',
  'holding',
  'San Francisco Tower, traffic lands west, runway one right, line up and wait',
  { action: 'lineup', runway: '01R' },
);
tower(
  '2030-tower-1555120',
  'United 2726',
  '28L',
  'final',
  'San Francisco Tower, traffic depart north, runway 28L cleared to land',
  { action: 'land', runway: '28L' },
);
tower(
  '2030-tower-1555120',
  'United 2726',
  '28L',
  'final',
  'after traffic departs north, runway 28L cleared to land',
);

function ground(
  source: string,
  scenario: string,
  elapsed: number,
  id: string,
  transcript: string,
  intent?: CommandIntent,
) {
  test(
    'Ground ' + (intent ? 'accept ' : 'reject ') + source + ' ' + transcript,
    () => {
      const host = createShiftHost(session(scenario), 'ground');
      const seat = host.connect('ground', 'eval');
      host.start();
      host.advance(elapsed);
      if (scenario === 'sfoPacific') {
        assert.equal(
          seat.send({
            id,
            intent: { action: 'taxi', destination: 'Y A L F C' },
          }).sequence,
          1,
        );
        host.advance(1);
      }
      const before = host.playerCommands;
      assert.equal(host.view.planes[id].controller, 'ground');
      const result = seat.send({ transcript });
      if (!intent) {
        assert.ok(!result.sequence && (result.dialogue || result.error));
        assert.equal(host.playerCommands, before);
        return;
      }
      assert.equal(result.sequence, before + 1, result.error);
      const command = host.view.recording.commands.at(-1)!;
      assert.equal(command.id, id);
      assert.deepEqual(JSON.parse(JSON.stringify(command.intent)), intent);
    },
  );
}

const taxi =
  'United 2380, runway 28L, taxi via Alpha Foxtrot, hold short runway ';
for (const name of ['1L', '1R']) {
  ground(
    '2030-ground-2864740',
    'sfoSchedule@645+1',
    80,
    'SFO-46155189',
    taxi + name,
    name === '1L'
      ? { action: 'taxi', destination: 'A F C', holdRunway: '01L' }
      : undefined,
  );
}
const route = 'runway 1R taxi via Alpha Alpha 1';
ground(
  '1800-ground-3459560',
  'sfoSchedule@810+30',
  119,
  'SFO-46156409',
  'Delta 977, San Francisco ground, good morning, ' + route,
  { action: 'taxi', destination: 'A A1' },
);
ground(
  '2030-ground-2131400',
  'sfoSchedule@810+30',
  119,
  'SFO-46156409',
  'Delta 977, give way to the Breeze off your left and then ' + route,
);
ground(
  '1800-ground-2206700',
  'sfoSchedule@810+30',
  119,
  'SFO-46156409',
  'Delta 977, ' +
    route +
    ', actually, just hold there for one second, I’ll call you right back',
);
for (const name of ['Hotel', 'Kilo']) {
  ground(
    '1800-ground-0981300',
    'sfoPacific',
    30,
    'UNITED 234',
    'United 234, passing ' + name + ' monitor Tower',
    name === 'Hotel' ? { action: 'monitorTower', destination: 'H' } : undefined,
  );
}
