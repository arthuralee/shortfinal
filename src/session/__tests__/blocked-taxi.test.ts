import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scenario,
  valleyDepartureEntries,
} from '../../certification/fixtures/valley.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

function valley(alternate = true, queue = false) {
  const airport = valleyDepartureEntries();
  // The reciprocal departure waits beside the route to Z, before the final hold.
  airport.directions['09'].routes = {
    entry: {
      queue: [[185, -100]],
      feed: [[150, -100]],
      line: [
        [140, -50],
        [120, 0],
      ],
    },
    exits: {},
  };
  const network = airport.ground!;
  network.segments.inner[1] = [1270, 100];
  network.segments.end[0] = [1270, 100];
  network.segments.branch = [
    [1270, 100],
    [1270, 250],
    [1350, 250],
  ];
  network.stands.north.departures['27'] = alternate
    ? ['branch', 'end']
    : ['end'];
  if (alternate) {
    network.turns.inner.push('branch');
  }
  network.taxiways!.branch = ['H'];
  network.departureEntries!['27'] = { branch: 'N2' };
  airport.directions['27'].routes!.alternateEntries!.N2 = {
    queue: [[1320, 250]],
    feed: [[1350, 250]],
    line: [
      [1350, 150],
      [1330, 0],
    ],
  };
  return scenario(airport, [
    {
      id: 'departing',
      callsign: 'UAL 55',
      rwy: '27',
      departureStand: 'north',
      due: 0,
      type: 'AT72',
      color: '#fff',
    },
    {
      id: 'blocking',
      callsign: 'UAL 56',
      rwy: queue ? '27' : '09',
      due: 0,
      type: 'AT72',
      color: '#fff',
    },
  ]);
}

test('a pilot proposes a reachable route around stopped traffic and Ground can approve it by voice', () => {
  const mission = valley();
  const tower = createTower(mission);
  const host = createShiftHost(tower, 'combined', () => true, 4);
  const seat = host.connect('ground', 'local');
  const towerSeat = host.connect('tower', 'local');
  host.start();
  const p = host.view.planes.departing;
  while (!host.view.finished && p.groundRequest !== 'taxi') host.advance(1);
  assert.equal<string>(p.groundRequest, 'taxi');

  function send(transcript: string) {
    return seat.send({ transcript });
  }
  assert.ok(send('United fifty five approved').error);
  assert.ok(
    send('United fifty five taxi runway two seven via Bravo Zulu').sequence,
  );
  host.finishReadback(host.view.events.at(-1)!);
  while (!host.view.finished && !p.blockedTaxi) host.advance(0.25);
  const request = host.view.events.find(
    (e) => e.radio === 'groundBlockedTaxi',
  )!;
  assert.equal(request.destination, 'H N2');
  assert.equal(request.frequency, 'ground');
  assert.match(request.text, /route blocked, request taxi via Hotel/);
  assert.ok(host.currentReport(request));
  assert.ok(p.groundSpeed > 0);
  const cue = readbackCue(mission.id, request);
  const registry = new Map([[mission.id, mission]]);
  const authorized = authorizeCue(cue, registry)!;
  const verify = compileReadbackValidation(
    authorized.text,
    authorized.readbackContext,
  );
  assert.ok(verify(request.text));
  assert.ok(!verify(request.text.replace('Hotel', 'Zulu')));
  assert.equal(authorizeCue({ ...cue, destination: 'X Y' }, registry), null);
  assert.equal(
    authorizeCue({ ...cue, scenario: 'another-airport' }, registry),
    null,
  );

  assert.equal(host.preview('United fifty five approved'), undefined);
  assert.ok(send('United fifty five approved').error);
  host.finishReadback(request);
  assert.equal(
    host.preview('United fifty five approved')?.radio,
    'groundReviseTaxi',
  );
  assert.ok(send('United fifty six approved').error);
  assert.ok(send('United fifty five via Bravo approved').error);
  host.setTransmitOn('tower');
  assert.ok(towerSeat.send({ transcript: 'United fifty five approved' }).error);
  host.setTransmitOn('ground');
  assert.ok(send('United fifty five via Hotel November two approved').sequence);
  const reply = host.view.events.at(-1)!;
  assert.equal(reply.radio, 'groundReviseTaxi');
  assert.equal(reply.destination, 'H N2');
  assert.equal(p.taxiRoute, 'B Z');
  host.finishReadback(reply);
  while (!host.view.finished && p.groundRequest !== 'tower') host.advance(1);
  assert.equal(p.groundRequest, 'tower');
  assert.equal(p.departureEntry, 'N2');
  assert.equal(p.clear, null);
  assert.equal(host.currentReport(request), false);
  assert.equal(host.playerCommands, 2);
  assert.equal(host.view.conflicts, 0);
  assert.equal(
    host.view.events.filter((e) => e.radio === request.radio).length,
    1,
  );
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('a lost or expired taxi proposal cannot grant a clearance, even after a repeat', () => {
  for (const delivered of [false, true]) {
    const host = createShiftHost(
      createTower(valley()),
      'combined',
      () => true,
      4,
    );
    const seat = host.connect('ground', 'local');
    host.start();
    const p = host.view.planes.departing;
    const say = (transcript: string) =>
      seat.send({ transcript: 'United 55 ' + transcript });
    while (!host.view.finished && p.groundRequest !== 'taxi') host.advance(1);
    assert.ok(say('taxi runway two seven via Bravo Zulu').sequence);
    host.finishReadback(host.view.events.at(-1)!);
    while (!host.view.finished && !p.blockedTaxi) host.advance(0.25);
    const request = host.view.events.find(
      (e) => e.radio === 'groundBlockedTaxi',
    )!;
    assert.ok(request.destination);
    host.finishReadback(request, delivered);
    if (delivered) host.advance(31);
    assert.ok(say('say again').text);
    const repeat = host.view.events.at(-1)!;
    assert.ok(repeat.repeated);
    host.finishReadback(repeat);
    for (const command of [
      'approved',
      'via Hotel November two approved',
      'proceed as requested',
    ]) {
      const result = say(command);
      assert.ok(result.error);
      assert.equal(result.dialogue, undefined);
    }
    assert.equal(host.playerCommands, 1);
    assert.equal(p.taxiRoute, 'B Z');
  }
});

test('a normal departure queue at the assigned runway entry is silent even when a different entry is reachable', () => {
  const tower = createTower(valley(true, true));
  const shift = tower.fresh('combined');
  const p = shift.planes.departing;
  tower.activate(shift);
  while (!shift.finished && p.groundRequest !== 'taxi') tower.step(shift, 0.25);
  assert.ok(
    tower.execute(shift, p.id, { action: 'taxi', destination: 'B Z' }).text,
  );
  while (shift.t < 150) tower.step(shift, 0.25);
  assert.equal(p.phase, 'taxiIn');
  assert.equal(p.groundSpeed, 0);
  assert.equal(p.departureEntry, shift.planes.blocking.departureEntry);
  assert.equal(
    shift.events.some((e) => e.radio === 'groundBlockedTaxi'),
    false,
  );
  assert.equal(shift.conflicts, 0);
});

test('a blocked aircraft without a reachable alternate holds clear and requests a route', () => {
  const tower = createTower(valley(false));
  const shift = tower.fresh('combined');
  const p = shift.planes.departing;
  tower.activate(shift);
  while (!shift.finished && p.groundRequest !== 'taxi') tower.step(shift, 0.25);
  assert.ok(
    tower.execute(shift, p.id, { action: 'taxi', destination: 'B Z' }).text,
  );
  while (shift.t < 150) tower.step(shift, 0.25);
  const requests = shift.events.filter((e) => e.radio === 'groundBlockedTaxi');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].destination, undefined);
  assert.match(requests[0].text, /request alternate routing/);
  assert.equal(p.groundSpeed, 0);
  assert.equal(p.phase, 'taxiIn');
  assert.equal(shift.conflicts, 0);
  assert.ok(
    Math.hypot(p.x - shift.planes.blocking.x, p.z - shift.planes.blocking.z) >=
      79,
  );
  assert.deepEqual(replayShift(tower, shift.recording), shift);
});

test('routine arrivals requesting Ground while another flight passes do not generate blocked route calls', () => {
  const tower = session('sfoSchedule@1020+30');
  const shift = tower.fresh('ground', 777);
  tower.activate(shift);
  let waiting = false;
  while (shift.t < 550 && !shift.finished) {
    for (const p of Object.values(shift.planes)) {
      if (p.arrival && p.taxiObstruction) waiting = true;
      if (!p.groundRequest) continue;
      const option = tower
        .actionOptions(p, shift)
        .find(
          (o) =>
            'action' in o &&
            ['taxi', 'monitorTower', 'crossInactive', 'contactTower'].includes(
              o.action,
            ),
        );
      if (option) tower.execute(shift, p.id, option);
    }
    tower.step(shift, 0.25);
  }
  assert.ok(waiting);
  assert.equal(
    shift.events.some((e) => e.radio === 'groundBlockedTaxi'),
    false,
  );
  assert.equal(shift.conflicts, 0);
});
