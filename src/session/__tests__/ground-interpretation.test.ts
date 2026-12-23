import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const sfo = session('sfoSchedule@810+30');
const multiRoute = session('sfoSchedule@630+1');
const id = 'SFO-46156409';
const taxi = 'taxi to runway 01R via A A1';
const spokenTaxi = 'taxi to runway zero one right via Alpha, Alpha one';
const spoken =
  'Delta nine seventy-seven, San Francisco Ground, please ' + spokenTaxi;

function start(
  mode: 'ground' | 'combined' = 'combined',
  tower = sfo,
  time = 119,
) {
  const host = createShiftHost(tower, mode);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(time);
  return { host, ground };
}

type Shift = ReturnType<typeof start>;

function offer(ground: Shift['ground'], transcript: string) {
  const result = ground.send({ transcript });
  assert(result.dialogue && result.resolveInstruction, transcript);
  return result.resolveInstruction;
}

function refusal(
  { host, ground }: Shift,
  transcript: string,
  proposal: string,
  requireOffer = false,
) {
  const before = host.snapshot();
  const result = ground.send({ transcript });
  if (requireOffer)
    assert(result.dialogue && result.resolveInstruction, transcript);
  const outcome = result.resolveInstruction?.(proposal) ?? result;
  assert(outcome.error, transcript + ' → ' + proposal);
  const after = host.snapshot();
  assert.deepEqual(after.state.planes, before.state.planes, transcript);
  assert.deepEqual(
    after.state.recording.commands,
    before.state.recording.commands,
    transcript,
  );
  assert.deepEqual(after.history, before.history, transcript);
  assert.equal(
    after.state.events.filter((event) => event.kind === 'clearance').length,
    before.state.events.filter((event) => event.kind === 'clearance').length,
    transcript,
  );
  return result;
}

for (const mode of ['ground', 'combined'] as const) {
  test(`Ground taxi interpretation in ${mode} records and reads back once and survives replay`, () => {
    const { host, ground } = start(mode);
    assert.equal(host.view.planes[id].groundRequest, 'taxi');
    assert.equal(host.voiceSeat(spoken), 'ground');
    const before = host.snapshot();
    assert.equal(host.preview(spoken), undefined);
    assert.deepEqual(host.snapshot(), before);
    const txCount = host.view.events.filter(
      (event) => event.kind === 'tx',
    ).length;
    const resolve = offer(ground, spoken);
    assert.equal(host.playerCommands, 0);
    assert.deepEqual(host.view.planes, before.state.planes);
    host.advance(1);
    const tick = host.tick;
    const outcome = resolve(taxi);
    assert.equal(outcome.error, undefined);
    assert.equal(outcome.sequence, 1);
    assert.equal(host.view.planes[id].taxiRoute, 'A A1');
    assert.equal(host.view.planes[id].groundRequest, undefined);
    const accepted = host.snapshot();
    assert(resolve(taxi).error);
    assert.deepEqual(host.snapshot(), accepted);
    assert.equal(
      host.view.events.filter((event) => event.kind === 'tx').length,
      txCount + 1,
    );
    const readbacks = host.view.events.filter(
      (event) => event.kind === 'clearance' && event.id === id,
    );
    assert.equal(readbacks.length, 1);
    assert.equal(readbacks[0].radio, 'groundTaxi');
    assert.equal(readbacks[0].frequency, 'ground');
    assert.equal(readbacks[0].rwy, '01R');
    assert.equal(readbacks[0].destination, 'A A1');
    assert.equal(readbacks[0].t, host.view.t);
    assert.deepEqual(accepted.history, [
      {
        actor: 'local',
        seat: 'ground',
        commandId: 1,
        sequence: 1,
        source: 'voice',
        tick,
        operation: id,
      },
    ]);
    const commands = host.view.recording.commands;
    assert.equal(commands.length, 1);
    assert.equal(commands[0].tick, tick);
    assert.equal(commands[0].id, id);
    assert.deepEqual(commands[0].intent, {
      action: 'taxi',
      destination: 'A A1',
      runway: undefined,
    });
    host.advance(5);
    assert.deepEqual(
      replayShift(sfo, host.view.recording).planes,
      host.view.planes,
    );
  });
}

test('Ground rejects a model that changes the action, adds restrictions or changes explicit taxi details', () => {
  for (const proposal of [
    'taxi',
    'taxi to runway 01R',
    'taxi to runway 01L via A A1',
    'taxi to runway 01 via A A1',
    'taxi to runway 01R via A',
    'taxi to runway 01R via A1 A',
    'taxi to runway 01R via A A1 A',
    'taxi via A A1',
    'taxi to runway 01R via A A1 hold short runway 01L',
    'taxi to runway 01R via A A1 then contact tower',
    'Delta 977 ' + taxi,
    'contact tower',
  ])
    refusal(start(), spoken, proposal, true);

  refusal(
    start(),
    'Delta 977, go ahead and taxi via Alpha Alpha one',
    taxi,
    true,
  );
  refusal(
    start(),
    'Delta 977, please taxi to runway zero one right',
    taxi,
    true,
  );
});

test('Ground cannot repair an unsafe or ambiguous original transmission', () => {
  for (const transcript of [
    'Delta 977, please taxi to runway 01L via Alpha Alpha one',
    'Delta 977, please taxi to runway 01 via Alpha Alpha one',
    'Delta 977, please taxi to runway 01R via Bravo Bravo one',
    'Delta 977, please taxi to runway 01R via Alpha',
    'Delta 977, please taxi to runway 01R via Alpha or Alpha one',
    'Delta 977, please ' + spokenTaxi + '?',
    'Delta 977, can you ' + spokenTaxi,
    'Delta 977, please ' + spokenTaxi + ' after the landing traffic',
    'Delta 977, if able, please ' + spokenTaxi,
    'Delta 977, do not ' + spokenTaxi,
    'Delta 977, please ' + spokenTaxi + ' but stop short of runway 01L',
    'Delta 977, please ' + spokenTaxi + ', then cross runway 01L',
    'Delta 977, please ' + spokenTaxi + ', then',
    'Delta 977, please ' + spokenTaxi + ', correction hold position',
    'Delta 977, please ' + spokenTaxi + ', Alaska 570',
    'Delta 977, please ' + spokenTaxi + ', Delta 977',
    'Delta 978, please ' + spokenTaxi,
    'Delta 977, Oakland Ground, please ' + spokenTaxi,
    'Delta 977, San Francisco Tower, please ' + spokenTaxi,
  ])
    refusal(start(), transcript, taxi);
});

test('Ground preserves the choice between two available routes', () => {
  const shift = start('combined', multiRoute, 32);
  const departure = 'SFO-46155078';
  const { host, ground } = shift;
  assert.ok(host.previewTaxi(departure, 'F C'));
  assert.ok(host.previewTaxi(departure, 'D C A L C'));
  const transcript =
    'United five seventy-three, go ahead and taxi runway two eight right via Delta Charlie Alpha Lima Charlie';
  refusal(shift, transcript, 'taxi runway 28R via F C', true);
  refusal(shift, transcript, 'taxi runway 28R', true);
  refusal(
    shift,
    'United 573, please taxi runway 28R',
    'taxi runway 28R via F C',
  );
  const ambiguous = refusal(
    shift,
    'United 573, please taxi runway 28R via Foxtrot Charlie or Delta Charlie Alpha Lima Charlie',
    'taxi runway 28R via D C A L C',
  );
  assert.equal(ambiguous.dialogue, undefined);
  assert.equal(ambiguous.resolveInstruction, undefined);
  assert.equal(
    offer(ground, transcript)('taxi runway 28R via D C A L C').sequence,
    1,
  );
  assert.equal(host.view.planes[departure].taxiRoute, 'D C A L C');
});

test('Ground corroborates a conversational taxi route and runway', () => {
  const { ground, host } = start('combined', multiRoute, 32);
  const transcript =
    'United 573, please take Foxtrot Charlie to runway two eight right';
  refusal({ host, ground }, transcript, 'taxi to runway 28R via FC', true);
  const resolve = offer(ground, transcript);
  assert.equal(resolve('taxi runway 28R via F C').sequence, 1);
  assert.equal(host.view.planes['SFO-46155078'].taxiRoute, 'F C');
});

test('a rejected Ground proposal consumes its pending interpretation', () => {
  const { host, ground } = start();
  const resolve = offer(ground, spoken);
  assert(resolve('taxi').error);
  const rejected = host.snapshot();
  assert(resolve(taxi).error);
  assert.deepEqual(host.snapshot(), rejected);
  assert.equal(host.playerCommands, 0);
});

test('a delayed Ground interpretation is void after a newer command or seat reassignment', () => {
  for (const change of [
    ({ ground }: Shift) => ground.send({ transcript: 'disregard' }),
    ({ ground }: Shift) => {
      assert.equal(
        ground.send({ id, intent: { action: 'taxi', destination: 'A A1' } })
          .sequence,
        1,
      );
    },
    ({ ground }: Shift) => ground.offer('relief').accept('relief'),
    ({ host }: Shift) => host.advance(13),
    ({ host }: Shift) => {
      host.pause(true);
      host.pause(false);
    },
    ({ host }: Shift) => host.setTransmitOn('tower'),
  ]) {
    const shift = start();
    const resolve = offer(shift.ground, spoken);
    change(shift);
    const before = shift.host.snapshot();
    assert(resolve(taxi).error);
    assert.deepEqual(shift.host.snapshot(), before);
  }
});

test('Tower cannot apply the corroborated Ground taxi clearance', () => {
  const { host } = start();
  const tower = host.connect('tower', 'local-tower');
  const before = host.snapshot();
  const result = tower.send({ transcript: spoken });
  assert((result.resolveInstruction?.(taxi) ?? result).error);
  assert.equal(host.playerCommands, 0);
  assert.deepEqual(host.view.planes, before.state.planes);
  assert.deepEqual(
    host.view.recording.commands,
    before.state.recording.commands,
  );
});

test('a Tower command leaves a pending Ground interpretation available in Combined', () => {
  const { ground, host } = start();
  const tower = host.connect('tower', 'local-tower');
  const resolve = offer(ground, spoken);
  assert.equal(
    tower.send({ id: 'SFO-46156811', intent: { action: 'continue' } }).sequence,
    1,
  );
  assert.equal(resolve(taxi).sequence, 2);
  assert.equal(host.view.planes[id].taxiRoute, 'A A1');
  assert.deepEqual(
    host.snapshot().history.map(({ seat, actor }) => [seat, actor]),
    [
      ['tower', 'local-tower'],
      ['ground', 'local'],
    ],
  );
});

test('Ground fallback preserves the local Tower station and explicit frequency', () => {
  const lake = createTower(defineScenario(sampleDefinition));
  const shift = start('combined', lake, 0);
  const { host, ground } = shift;
  const transcript = 'United seventy-seven, Lake Ground, please contact tower';
  refusal(shift, transcript.replace('Lake', 'San Francisco'), 'contact tower');
  refusal(shift, transcript, 'contact tower 120.300', true);
  refusal(shift, transcript + ' on 120.300', 'contact tower', true);
  refusal(shift, transcript + ' on 120.300', 'contact tower 120.350', true);
  refusal(shift, transcript + ' on 120.350', 'contact tower 120.300');
  assert.equal(
    offer(ground, transcript + ' on 120.300')('contact tower 120.300').sequence,
    1,
  );
  assert.equal(host.view.planes['UAL 77'].controller, 'tower');
  refusal(shift, transcript, 'contact tower');
});

test('Ground cannot select one of two live aircraft with the same callsign', () => {
  const lake = createTower(
    defineScenario({
      ...sampleDefinition,
      traffic: sampleDefinition.traffic.map((flight) => ({
        ...flight,
        callsign: 'UAL 77',
      })),
    }),
  );
  const shift = start('combined', lake, 0);
  assert.equal(Object.keys(shift.host.view.planes).length, 2);
  refusal(
    shift,
    'United seventy-seven, Lake Ground, please contact tower',
    'contact tower',
  );
});

test('Ground hold and resume interpretations use the aircraft surface context', () => {
  const shift = start();
  const { host, ground } = shift;
  const hold = 'Delta 977, please hold position';
  const resume = 'Delta 977, go ahead and resume taxi';
  refusal(shift, hold, 'hold position');
  assert.equal(ground.send({ transcript: 'Delta 977 ' + taxi }).sequence, 1);
  assert.equal(offer(ground, hold)('hold position').sequence, 2);
  assert.equal(host.view.planes[id].taxiHeld, true);
  assert.equal(offer(ground, resume)('resume taxi').sequence, 3);
  assert.ok(!host.view.planes[id].taxiHeld);
});
