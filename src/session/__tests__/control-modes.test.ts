import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airport, scenario } from '../../certification/fixtures/valley.ts';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const practice = session('sfoPacific');

test('Ground hands off every active crossing before simulated Tower proceeds, including the departure runway', () => {
  const tower = session('sfoSchedule@630+1');
  const host = createShiftHost(tower, 'ground');
  const ground = host.connect('ground', 'local');
  assert.throws(() => host.connect('tower', 'local'), /simulated/);
  host.start();
  const s = host.view;
  const flight = Object.values(s.planes).find((p) => !p.arrival)!;
  const direct = host.previewTaxi(flight.id, 'A F C')!;
  const perimeter = host.previewTaxi(flight.id, 'A L F C')!;
  assert.deepEqual(direct.crossings, ['01L', '01R', '28L']);
  assert.deepEqual(perimeter.crossings, ['28L']);
  assert.equal(host.previewTaxi(flight.id, 'Z'), undefined);
  assert.equal(flight.taxiRoute, undefined);
  assert.equal(host.playerCommands, 0);
  const holds: string[] = [];
  while (!s.finished) {
    for (const p of Object.values(s.planes)) {
      if (!p.groundRequest) continue;
      const options = host.actionOptions(p);
      const intent =
        p.id === flight.id && p.groundRequest === 'taxi'
          ? options.find(
              (choice) => 'action' in choice && choice.destination === 'A F C',
            )
          : options[0];
      assert.ok(intent && 'action' in intent);
      if (intent.action === 'contactTower') {
        const runway = p.holdShortRunway ?? p.rwy;
        holds.push(runway);
        assert.ok(
          ground.send({ id: p.id, intent: { action: 'crossInactive', runway } })
            .error,
        );
        assert.equal(p.controller, 'ground');
      } else assert.equal(intent.action, 'taxi');
      assert.equal(ground.send({ id: p.id, intent }).error, undefined);
    }
    host.advance(1);
  }
  assert.deepEqual(holds, ['01L', '01R', '28L', '28R']);
  assert.equal(s.conflicts, 0);
  assert.equal(s.moved, 2);
  assert.equal(s.score, 200);
  assert.equal(host.playerCommands, 6);
  assert.equal(s.recording.commands.length, 6);
  assert.deepEqual(replayShift(tower, s.recording), {
    ...s,
    events: s.events.filter((e) => e.kind !== 'advisory'),
  });
});

test('Combined uses both transmitters once per addressed aircraft and waits for both human clearances', () => {
  const host = createShiftHost(practice, 'combined');
  const seats = {
    tower: host.connect('tower', 'local'),
    ground: host.connect('ground', 'local'),
  };
  host.start();
  host.advance(36);
  const departure = host.view.planes['UNITED 234'];
  const arrival = host.view.planes['SINGAPORE 32'];
  assert.equal(arrival.clear, null);
  assert.equal(departure.groundRequest, 'taxi');
  const taxi =
    'United two thirty four, taxi runway two eight left via Yankee Alpha Lima Foxtrot Foxtrot two';
  const land =
    'San Francisco Tower, Singapore thirty two, runway two eight right cleared to land';
  assert.equal(host.transmitOn, 'both');
  const snapshot = host.snapshot();
  assert.equal(host.voiceSeat(taxi), 'ground');
  assert.equal(host.voiceSeat(land), 'tower');
  assert.equal(
    host.voiceSeat('Singapore thirty two, are you cleared to land?'),
    'tower',
  );
  assert.equal(host.voiceSeat('United 234, Ground, can you taxi?'), 'ground');
  assert.equal(host.preview(taxi)?.frequency, 'ground');
  assert.equal(host.preview(land)?.radio, 'land');
  assert.equal(host.voiceSeat('You, ' + taxi), 'ground');
  assert.deepEqual(host.preview('You, ' + taxi), host.preview(taxi));
  const restarted = 'Uh let me see, Singapore 32 runway 28R cleared to land';
  assert.equal(host.voiceSeat(restarted), 'tower');
  assert.deepEqual(host.preview(restarted), host.preview(land));
  assert.equal(host.preview('disregard ' + restarted), undefined);
  assert.deepEqual(host.snapshot(), snapshot);
  assert.ok(
    seats.tower.send({ id: departure.id, intent: { action: 'taxi' } }).error,
  );
  assert.ok(seats.ground.send({ transcript: land }).error);
  assert.equal(host.view.events.at(-1)?.kind, 'advisory');
  assert.equal(host.playerCommands, 0);
  for (const transcript of [taxi, land])
    assert.equal(
      seats[host.voiceSeat(transcript)].send({ transcript }).error,
      undefined,
    );
  assert.equal(departure.taxiRoute, 'Y A L F F2');
  assert.equal(arrival.clear, 'land');
  assert.deepEqual(
    host.snapshot().history.map((entry) => entry.seat),
    ['ground', 'tower'],
  );
  host.setTransmitOn('tower');
  assert.deepEqual(host.actionOptions(departure), []);
  assert.equal(host.preview('United 234 hold position'), undefined);
  host.setTransmitOn('ground');
  assert.deepEqual(host.actionOptions(arrival), []);
  assert.equal(
    seats.ground.send({ transcript: 'United 234, hold position' }).sequence,
    3,
  );
  assert.equal(departure.taxiHeld, true);
  assert.equal(
    seats.ground.send({ transcript: 'United 234, resume taxi' }).sequence,
    4,
  );
  assert.deepEqual(
    replayShift(practice, host.view.recording).planes,
    host.view.planes,
  );
});

test('switching transmitters cancels a delayed interpretation', () => {
  const host = createShiftHost(practice, 'combined');
  const seat = host.connect('tower', 'local');
  host.start();
  const reply = seat.send({
    transcript:
      'Singapore thirty-two, you are cleared to land on runway two eight right.',
  });
  assert.ok(reply.resolveInstruction);
  host.setTransmitOn('ground');
  assert.ok(reply.resolveInstruction('runway 28R cleared to land').error);
  assert.equal(host.playerCommands, 0);
});

test('simulated Tower sequences an untraced Lake departure behind short final regardless of fleet order', () => {
  const tower = createTower(
    defineScenario({ ...sampleDefinition, checkIn: 2600 }),
  );
  function run(reverse: boolean) {
    const s = tower.fresh('ground');
    if (reverse)
      s.planes = Object.fromEntries(Object.entries(s.planes).reverse());
    tower.activate(s);
    const id = 'UAL 77';
    assert.equal(
      tower.issue(s, id, { action: 'contactTower' }).error,
      undefined,
    );
    while (s.t < 10) tower.step(s, 0.05);
    assert.equal(s.planes[id].phase, 'holding');
    assert.equal(s.planes['UAL 1243'].clear, 'land');
    while (!s.finished) {
      for (const p of Object.values(s.planes))
        if (p.groundRequest === 'taxi')
          assert.equal(
            tower.issue(s, p.id, { action: 'taxi' }).error,
            undefined,
          );
      tower.step(s, 0.05);
    }
    assert.equal(s.conflicts, 0);
    assert.equal(s.moved, 2);
    return s;
  }
  assert.deepEqual(run(true), run(false));
});

test('simulated Tower protects reciprocal and transverse runways while parallel departures can go together', () => {
  for (const other of ['09', '18', '26']) {
    const field = airport();
    field.directions['27'].taxiIn = false;
    const fixture = scenario(field);
    const tower = createTower(
      defineScenario({
        ...fixture,
        active: ['27', other],
        traffic: ['27', other].map((rwy, index) => ({
          id: 'VAL ' + (index + 1),
          rwy,
          due: 0,
          type: 'AT72',
          color: '#fff',
        })),
      }),
    );
    const shift = tower.fresh('ground');
    tower.activate(shift);
    for (const p of Object.values(shift.planes))
      assert.equal(
        tower.issue(shift, p.id, { action: 'contactTower' }).error,
        undefined,
      );
    for (let i = 0; i < 40; i++) tower.step(shift, 0.05);
    assert.equal(shift.planes['VAL 1'].phase, 'turning');
    assert.equal(
      shift.planes['VAL 2'].phase,
      other === '26' ? 'turning' : 'holding',
      other,
    );
  }
});
