import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { createTower } from '../../simulation/tower.ts';

for (const [scenario, flight, transcript, plain, action] of [
  [
    'sfoSchedule@833+30',
    'UAL1791',
    'United seventeen ninety-one San Francisco Tower runway zero one right line up and wait. Traffic departing west.',
    'United 1791 runway 01R line up and wait',
    'lineup',
  ],
  [
    'sfoSchedule@810+30',
    'AAL1022',
    'American ten twenty-two, San Francisco Tower, traffic is on a 5 mile final, runway 1 left cleared for takeoff',
    'American 1022 runway 01L cleared for takeoff',
    'takeoff',
  ],
  [
    'sfoPacific',
    'UNITED 234',
    'United 234 runway 28 left cleared for takeoff, caution wake turbulence, Boeing triple seven departing the parallel',
    'United 234 runway 28L cleared for takeoff',
    'takeoff',
  ],
]) {
  test(
    flight +
      ' hears one clearance with the advisory left in the controller log',
    () => {
      const host = createShiftHost(session(scenario), 'tower', () => true);
      const seat = host.connect('tower', 'local');
      host.start();
      const { id } = host.view.schedule.find(
        (f) => f.flight === flight || f.id === flight,
      );
      while (host.view.t < 500 && host.view.planes[id]?.phase !== 'holding')
        host.advance(1);
      const plane = host.view.planes[id];
      const baseline = host.preview(plain);
      assert.equal(baseline?.radio, action);
      assert.deepEqual(host.preview(transcript), baseline);
      assert.equal(host.playerCommands, 0);
      const result = seat.send({ transcript });
      assert.equal(result.dialogue, undefined);
      assert.equal(result.sequence, 1);
      const reply = host.view.events.at(-1);
      assert.deepEqual(reply, baseline);
      assert.equal(host.view.events.at(-2)?.text, 'YOU · ' + transcript);
      host.advance(1);
      assert.equal(plane.clear, null);
      host.finishReadback(reply);
      host.advance(1);
      assert.equal(plane.clear, action);
      assert.equal(host.playerCommands, 1);
    },
  );
}

const lake = createTower(defineScenario(sampleDefinition));

test('directional traffic and wake suffixes keep the addressed runway and airline flight', () => {
  const tower = session('sfoPacific');
  const host = createShiftHost(tower);
  host.start();
  const clear = 'runway 28R cleared to land';
  const plain = 'Singapore 32 ' + clear;
  const baseline = host.preview(plain);
  assert.equal(baseline?.radio, 'land');
  for (const transcript of [
    'Singapore 32 Heavy, San Francisco Tower, traffic depart north, ' + clear,
    'San Francisco Tower, Singapore 32 Heavy, traffic departs north, winds are zero three zero at six, ' +
      clear,
    clear + ', traffic will depart north, Singapore 32 Heavy',
  ])
    assert.deepEqual(host.preview(transcript), baseline, transcript);
  for (const transcript of [
    'Singapore 32 Super, ' + clear,
    'Singapore 32 Heavy Heavy, ' + clear,
    'Singapore 32, traffic will depart, ' + clear,
    'Singapore 32, after traffic departs north, ' + clear,
    'Singapore 32, traffic departs north runway 1L, ' + clear,
    'Singapore 32, cleared to land, traffic departs north runway 28R',
    'Singapore 32, traffic will depart north, United 234, ' + clear,
  ])
    assert.equal(host.preview(transcript), undefined, transcript);
  const p = structuredClone(host.view.planes['SINGAPORE 32']);
  const other = { ...p, id: 'other', callsign: 'SINGAPORE 32T' };
  const flights = { [p.id]: p, other };
  assert.equal(
    tower.parse('Singapore 32 Tango, ' + clear, flights).id,
    other.id,
  );
  assert(tower.parse('Singapore 32 Heavy, Tango, ' + clear, flights).error);
  p.motion.perf = { ...p.motion.perf, wake: 'J' };
  const roster = { [p.id]: p };
  assert.deepEqual(
    tower.parse('Singapore 32 Super ' + clear, roster),
    tower.parse(plain, roster),
  );
  assert(tower.parse('Singapore 32 Heavy ' + clear, roster).error);
});

test('an intersecting final requires a real arrival and a separate departure clearance', () => {
  const tower = session('sfoSchedule@833+30');
  const host = createShiftHost(tower, 'tower', undefined, 42);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(316);
  const call = 'SkyWest 5920, ';
  const takeoff = 'runway 01L cleared for takeoff';
  const lineup = 'runway 1 left, line up and wait';
  const report =
    "traffic's on a two and a half-mile final for the intersecting runway";
  const baseline = host.preview(call + takeoff);
  assert.equal(baseline?.radio, 'takeoff');
  const transcript = call + report + ', ' + takeoff;
  assert.deepEqual(host.preview(transcript), baseline);
  assert.deepEqual(
    host.preview(
      call +
        takeoff +
        ', traffic on a four mile final for the intersecting runway',
    ),
    baseline,
  );
  const line = host.preview(call + lineup);
  assert.equal(line?.radio, 'lineup');
  for (const traffic of ['traffic lands west', 'traffic landing west', report])
    assert.deepEqual(host.preview(call + lineup + ', ' + traffic), line);
  const planes = host.view.planes;
  const p = planes[baseline.id];
  assert(tower.parse(transcript, { [p.id]: p }).error);
  for (const command of [
    report + ' cleared for takeoff',
    report + ' runway 01R cleared for takeoff',
    'after ' + report + ' ' + takeoff,
    takeoff + ' ' + report + ' runway 01L',
    takeoff + ' ' + report + ' hold short 28R',
    report + ' go around',
    report + ' runway 01L cleared to land',
    report + ' runway 01L cleared for takeoff if able',
  ]) {
    const rejected = call + command;
    assert.equal(host.preview(rejected), undefined, rejected);
    const result = seat.send({ transcript: rejected });
    assert.equal(result.sequence, undefined);
    assert.equal(result.resolveInstruction?.(takeoff).sequence, undefined);
    assert.equal(host.playerCommands, 0);
  }
  assert.equal(seat.send({ transcript }).sequence, 1);
  assert.equal(p.clear, 'takeoff');
});

test('Tower accepts complete traffic and wake reports alongside wind, entry, and runway qualifiers', () => {
  const { planes } = lake.fresh();
  const id = 'UAL 77';
  for (const transcript of [
    'United 77 Lake Tower traffic on a five-mile final wind calm runway zero nine cleared for takeoff',
    'United 77, runway 09, wind 270 at 10, traffic departing to the northwest, cleared for takeoff',
    'United 77 traffic on short final runway 09 cleared for takeoff caution wake turbulence',
    'United 77 caution wake turbulence Boeing triple seven departing the parallel runway zero nine cleared for takeoff',
    'United 77 caution wake turbulence departing on the parallel runway 09 cleared for takeoff',
    'United 77 runway 09 cleared for takeoff caution wake turbulence departure on the parallel runway',
    'United 77 runway 09 cleared for takeoff caution wake turbulence Boeing 777 departing on the parallel runway',
    'Runway 09 cleared for takeoff, caution wake turbulence, Airbus A350 departing east, United 77',
  ]) {
    assert.deepEqual(
      lake.parse(transcript, planes),
      { id, action: 'takeoff', runway: '09' },
      transcript,
    );
  }
  assert.deepEqual(
    lake.parse(
      'United 77 runway 09 at Bravo line up and wait traffic departing west',
      {
        ...planes,
        [id]: { ...planes[id], departureEntry: 'B' },
      },
    ),
    { id, action: 'lineup', runway: '09', departureEntry: 'B' },
  );
});

test('a conversational clearance with traffic still requires a matching AI proposal', () => {
  const host = createShiftHost(lake);
  const seat = host.connect('tower', 'local');
  host.start();
  const transcript =
    'United 77 traffic on a five mile final, you are cleared for takeoff on runway 09';
  for (const instruction of [
    'runway 09 line up and wait',
    'runway 27 cleared for takeoff',
  ]) {
    const { resolveInstruction } = seat.send({ transcript });
    assert.ok(resolveInstruction?.(instruction).error);
    assert.equal(host.playerCommands, 0);
  }
  const { resolveInstruction } = seat.send({ transcript });
  assert.equal(
    resolveInstruction?.('runway 09 cleared for takeoff').sequence,
    1,
  );
});

test('advisories cannot supply the clearance, conceal a restriction, or retarget the pilot through dialogue', () => {
  const host = createShiftHost(lake);
  const seat = host.connect('tower', 'local');
  host.start();
  for (const words of [
    'traffic departing west',
    'traffic on a five mile final cleared for takeoff',
    'cleared for takeoff traffic on a five mile final runway 09',
    'traffic on a five mile final runway 27 cleared for takeoff',
    'traffic departing west runway 09 cleared for takeoff runway',
    'traffic departing west runway 091 cleared for takeoff',
    'traffic on final runway 09 at Bravo cleared for takeoff',
    'runway 09 cleared for takeoff traffic departing west runway 27',
    'runway 09 cleared for takeoff traffic departing west hold short of runway 09',
    'runway 09 cleared for takeoff after traffic departing west',
    'caution wake turbulence departure on the parallel runway 27 runway 09 cleared for takeoff',
    'caution wake turbulence departure on the parallel runway 09 hold short then cleared for takeoff',
    'caution wake turbulence departure on the parallel cleared for takeoff',
    'cleared for takeoff caution wake turbulence departure on the parallel runway 09',
    'runway 09 cleared for takeoff caution wake turbulence cancel takeoff clearance',
    'runway 09 cleared for takeoff caution wake turbulence Boeing 777 departing the parallel if able',
    'runway 09 cleared for takeoff caution wake turbulence United 1243 departing the parallel',
    'runway 09 cleared for takeoff traffic departing west?',
    'traffic is on a five mile final runway 09 not cleared for takeoff',
    'runway 09 cleared for takeoff traffic departing',
    'runway 09 cleared for takeoff traffic departing west or line up and wait',
  ]) {
    const transcript = 'United 77 ' + words;
    assert.equal(host.preview(transcript), undefined, transcript);
    const result = seat.send({ transcript });
    const outcome =
      result.resolveInstruction?.('runway 09 cleared for takeoff') ?? result;
    assert.ok(outcome.error, transcript);
    assert.equal(host.playerCommands, 0, transcript);
  }
});
