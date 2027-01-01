import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import hashes from '../../../scripts/fleet/sha256.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayShift } from '../replay/recording.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { session } from '../../session/registry.ts';
import { createAirportGeometry } from '../../airports/geometry.ts';
import {
  GATE_WAIT,
  PUSHBACK_SPEED,
  SURFACE_SPACING,
} from '../movement/aircraft-dynamics.ts';
import { performanceFor } from '../../aircraft/performance.ts';
import { defaultMission, missions } from '../../scenarios/missions.ts';
import {
  resolveScenario,
  scheduleFlights,
  scheduleWindowId,
} from '../../scenarios/scenario.ts';
import { authorizeCue } from '../../server/voice.ts';
import { equipment, resolveAppearance } from '../../aircraft/catalog.ts';
import { controllerTransmission } from '../../radio/controller-transmission.ts';

const base = session('sfoSchedule').mission;
const hard = session('sfoSchedule@630+30');
const approachTime = (type: string) =>
  base.checkIn / performanceFor(type, base.approach).approach;

function runUntil(tower, shift, time) {
  while (shift.t < time && !shift.finished)
    tower.step(shift, Math.min(0.05, time - shift.t));
}

function isolate(shift, ids: string[]) {
  shift.queue = shift.queue.filter(([id]) => ids.includes(id));
  for (const id of Object.keys(shift.planes)) {
    if (!ids.includes(id)) delete shift.planes[id];
  }
}

test('Alaska 570 can still cross 28L after an early Ground transfer and a delayed Tower response', () => {
  const tower = session('sfoSchedule@810+30');
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  const say = (transcript: string) => seat.send({ transcript });
  const { id } = host.view.schedule.find((p) => p.flight === 'ASA570');
  host.start();
  host.advance(1);
  const p = host.view.planes[id];
  assert(
    say('Alaska five seventy runway two eight right cleared to land').text,
  );
  while (host.view.t < 240 && p.phase !== 'vacated') host.advance(1);
  assert(say('Alaska five seventy contact ground').text);
  const cross = 'Alaska five seventy cross runway two eight left';
  assert.match(say(cross).error, /return to Tower for runway 28L/);
  host.advance(90);
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.crossingRequest, '28L');
  assert.equal(p.controller, 'tower');
  const calls = host.view.events.filter(
    (e) => e.id === id && e.radio === 'requestCrossing',
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].position, { taxiway: 'T' });
  assert.match(calls[0].text, /request crossing on Tango\./);
  assert.match(
    calls[0].text,
    /Alaska five seventy, back with you, holding short of runway two eight left/,
  );
  assert(
    !host.view.events.some((e) => e.id === id && e.radio === 'requestGround'),
  );
  assert.equal(host.playerCommands, 2);
  assert(say(cross + ' then contact ground').text);
  assert.equal(p.phase, 'crossing');
  assert.equal(p.controller, 'tower');
  host.advance(45);
  assert.equal(p.controller, 'ground');
  assert.equal(p.phase, 'taxi');
  const deadline = host.view.t + 300;
  while (p.phase !== 'parked' && !host.view.finished && host.view.t < deadline)
    host.advance(1);
  assert.equal(p.controller, 'ramp');
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
  assert.equal(p.phase, 'parked');
  assert.equal(host.view.moved, 1);
  assert.equal(host.playerCommands, 3);
});

test('pilot dialogue addresses the actual flight and uses its tower-frequency state', () => {
  const tower = session('sfoSchedule@810+20');
  const shift = tower.fresh();
  const { id, due } = shift.schedule.find(({ flight }) => flight === 'AAL1022');
  isolate(shift, [id]);
  const reception = 'American 1022, are you there?';
  runUntil(tower, shift, due);
  assert.equal(tower.addressedPilot(reception, shift.planes), id);
  assert.equal(tower.pilotSituation(shift.planes[id]), null);
  const count = shift.events.length;
  const silent = tower.transmit(shift, reception);
  assert.ifError(silent.error);
  assert.equal(silent.dialogue, undefined);
  assert.equal(silent.text, undefined);
  assert.equal(shift.events.length, count);
  while (
    shift.t < due + 180 &&
    !shift.finished &&
    shift.planes[id]?.controller !== 'tower'
  )
    tower.step(shift, 0.05);
  const situation = tower.pilotSituation(shift.planes[id]);
  assert(situation, 'American 1022 reached Tower frequency');
  assert.equal(situation.holdingShort, '01L');
  assert.equal(situation.onRunway, null);
  assert.equal(
    tower.addressedPilot(
      'Can you hold there, American ten twenty-two?',
      shift.planes,
    ),
    id,
  );
  for (const hail of [reception, 'American 1022 are you with me?']) {
    const result = tower.transmit(shift, hail);
    assert.match(result.text ?? '', /^Affirm/);
    assert.equal(result.dialogue, undefined);
  }
  for (const line of [
    'American 1022, are you cleared for takeoff on runway 01L',
    'American 1022, can you cross runway 01L',
    'American 1022, report where you are holding',
    'American 1022, taxi to the gate',
    'American 1022, runway 01L cleared for takeoff or still holding',
    'American 1022, runway 01L cleared for takeoff?',
    'American 1022, hold short of runway 01L or proceed across it',
    'American 1022, hold short of runway 01L?',
  ])
    assert(tower.parse(line, shift.planes).dialogue, line);
  assert(
    tower.parse('American 1022, runway 01L, cleared for takeoff', shift.planes)
      .action,
  );
  assert.equal(
    tower.parse(
      'American 1022, runway 01L, wind zero one zero at eight, cleared for takeoff',
      shift.planes,
    ).action,
    'takeoff',
  );
  assert.equal(
    tower.addressedPilot('American 1023 are you there?', shift.planes),
    undefined,
  );
});

function taxiToCharlie(tower, shift, id, deadline) {
  while (!shift.planes[id] && shift.t < deadline && !shift.finished)
    tower.step(shift, 0.05);
  assert(shift.planes[id], 'departure admitted to the apron');
  const { crossings } = tower.previewTaxi(id, shift.planes[id].taxiRoute);
  assert.equal(crossings.at(-1), '28L');
  for (const runway of crossings) {
    const holding = () => shift.planes[id]?.holdShortRunway === runway;
    while (shift.t < deadline && !shift.finished && !holding())
      tower.step(shift, 0.05);
    assert(holding(), 'departure reached runway ' + runway);
    if (runway !== '28L')
      assert(tower.command(shift, id, 'cross', runway).text);
  }
}

test('preset radio check-ins start within five seconds of opening', () => {
  const schedule = base.recordedSchedule;
  for (const { label, start, minutes } of schedule.presets) {
    const tower = session(scheduleWindowId(base.id, start, minutes));
    const shift = tower.fresh();
    tower.activate(shift);
    runUntil(tower, shift, 5);
    const firstCall = shift.events.find((event) => event.radio);
    assert.equal(firstCall?.radio, 'visual', label);
    assert(shift.planes[firstCall.id], label);
    assert.equal(
      shift.clockStart + shift.shiftDuration,
      (start + minutes) * 60 + 240,
    );
    const recorded = new Map(
      scheduleFlights(schedule, start, minutes).map((flight) => [
        flight.id,
        flight,
      ]),
    );
    assert.equal(shift.schedule.length, recorded.size, label);
    for (const flight of shift.schedule) {
      const original = recorded.get(flight.id);
      assert.equal(flight.second, original.second, label);
      assert.equal(
        shift.clockStart + flight.due,
        original.departureStand
          ? Math.max(shift.clockStart, original.due)
          : original.due,
        label,
      );
    }
  }
});

test('all recorded same-runway arrivals have room for the modeled rollout', () => {
  const arrivals = base.recordedSchedule.flights.filter((f) => f.arrival);
  const previous = new Map<string, (typeof arrivals)[number]>();
  for (const flight of arrivals) {
    const touchdown = flight.due + approachTime(flight.type);
    const preceding = previous.get(flight.rwy);
    const earliest = preceding
      ? preceding.due + approachTime(preceding.type) + 60
      : -Infinity;
    assert(Math.abs(touchdown - Math.max(flight.second, earliest)) < 1e-7);
    if (preceding) assert(flight.due > preceding.due);
    previous.set(flight.rwy, flight);
  }
  const lead = arrivals.find((f) => f.flight === 'SKW5831');
  const follower = arrivals.find((f) => f.flight === 'UAL1668');
  assert.equal(follower.rwy, lead.rwy);
  assert.equal(follower.second - lead.second, 14);
  assert.notEqual(approachTime(lead.type), approachTime(follower.type));

  const shift = hard.fresh();
  isolate(shift, [lead.id, follower.id]);
  for (const [, , due] of [...shift.queue]) {
    runUntil(hard, shift, due);
    const checkIn = shift.events.find(
      (e) => e.radio === 'visual' && e.t === due,
    );
    assert(hard.command(shift, checkIn.id, 'land').text);
  }
  runUntil(hard, shift, 540);
  const touchdowns = shift.events.filter(
    (e) => e.text === 'Touchdown runway 28L.',
  );
  assert.deepEqual(
    touchdowns.map((e) => e.id),
    [lead.id, follower.id],
  );
  assert(touchdowns[1].t - touchdowns[0].t >= 60 - 0.1);
  assert.equal(shift.conflicts, 0);
});

test('recorded equipment and compatible paint use the fleet catalog across the full day', () => {
  const flights = base.recordedSchedule.flights;
  const appearance = (flight: string) =>
    flights.find((row) => row.flight === flight).appearance;
  assert.deepEqual(appearance('ASA620'), {
    equipment: 'b738-scimitar',
    livery: 'asa-b738',
  });
  const paints = new Set<string>();
  for (const row of flights) {
    const paint = resolveAppearance(row.appearance)?.livery;
    assert.ok(paint, row.flight);
    paints.add(paint);
  }
  for (const paint of paints) {
    const file = 'liveries/' + paint + '.webp';
    const bytes = readFileSync('dist/client/models/' + file);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      hashes[file],
      file,
    );
  }
  assert.deepEqual(appearance('SKW6404'), {
    equipment: 'e75l',
    livery: 'aal-e75l',
  });
  assert.deepEqual(appearance('SKW4632'), {
    equipment: 'e75l',
    livery: 'unitedexpress-e75l',
  });
  assert.deepEqual(appearance('DAL977'), {
    equipment: 'a321',
    livery: 'dal-a321',
  });
  assert.deepEqual(appearance('DAL1053'), {
    equipment: 'a319',
    livery: 'dal-a319',
  });
  assert.deepEqual(appearance('UAL189'), {
    equipment: 'b772-ge90',
    livery: 'ual-b772',
  });
  assert.deepEqual(appearance('UAL853'), {
    equipment: 'b772-ge90',
    livery: 'ual-b772',
  });

  const replacement = flights.find((row) => row.flight === 'CSN658');
  assert.equal(replacement.type, 'B77W');
  assert.deepEqual(replacement.appearance, {
    equipment: 'b772-ge90',
    livery: 'csn-b772',
  });
  assert.equal(equipment[replacement.appearance.equipment].type, 'B772');
  const tower = session('sfoSchedule@36+1');
  const { motion, type } = tower.fresh().planes[replacement.id];
  assert.equal(type, 'B77W');
  assert.equal(motion.perf.rotation, performanceFor(type).rotation);
  assert.notEqual(motion.perf.rotation, performanceFor('B772').rotation);
});

test('the recorded UAL573 departure waits for Tower at Charlie', () => {
  const shift = hard.fresh();
  const flight = shift.schedule.find((f) => f.flight === 'UAL573');
  isolate(shift, [flight.id]);
  runUntil(hard, shift, flight.due);
  assert.equal(shift.planes[flight.id].phase, 'gate');
  taxiToCharlie(hard, shift, flight.id, flight.due + 325);
  const p = shift.planes[flight.id];
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.holdShortRunway, '28L');
  const position = [p.x, p.z];
  runUntil(hard, shift, shift.t + 10);
  assert.deepEqual([p.x, p.z], position);
  const combined = structuredClone(shift);
  const crossAndHold = hard.parse(
    'United five seventy three cross runway 28L and hold short of runway 28R',
    combined.planes,
  );
  assert(hard.clearance(combined, crossAndHold.id, crossAndHold.actions).text);
  const afterClearance = combined.events.length - 1;
  runUntil(hard, combined, combined.t + 70);
  assert.equal(combined.planes[p.id].phase, 'holding');
  assert.deepEqual(
    combined.events
      .slice(afterClearance)
      .filter((e) => e.radio)
      .map((e) => e.radio),
    ['crossHold'],
  );
  const { cue, text } = controllerTransmission(p, 'cross', hard.mission);
  assert.match(text, /cross runway two eight left/);
  assert(authorizeCue(cue));
  const clearance = hard.parse(
    'United five seventy three cross runway 28L',
    shift.planes,
  );
  assert.equal(clearance.id, p.id);
  assert(hard.clearance(shift, clearance.id, clearance.actions).text);
  assert(hard.occupied(shift, '28L'));
  const readback = shift.events.find(
    (e) => e.id === p.id && e.radio === 'cross',
  );
  assert(
    authorizeCue({
      id: p.id,
      scenario: shift.mode,
      radio: readback.radio,
      rwy: readback.rwy,
    }),
  );
  runUntil(hard, shift, shift.t + 70);
  assert.equal(p.phase, 'holding');
  assert(!hard.occupied(shift, '28L'));
  assert.equal(
    shift.events.filter(
      (e) => e.id === p.id && e.radio === 'departureCheckIn' && e.rwy === '28R',
    ).length,
    0,
  );
});

test('UAL2842 can clear the intersection ahead of SKW5831 with time to spare', () => {
  const shift = hard.fresh();
  const arrival = shift.schedule.find((f) => f.flight === 'SKW5831');
  const departure = shift.schedule.find((f) => f.flight === 'UAL2842');
  isolate(shift, [arrival.id, departure.id]);
  const touchdown = arrival.second - shift.clockStart;
  runUntil(hard, shift, touchdown - 35);
  assert(hard.command(shift, arrival.id, 'land').text);
  const late = structuredClone(shift);
  assert(hard.command(shift, departure.id, 'takeoff').text);
  runUntil(hard, shift, touchdown + 65);
  assert.equal(shift.planes[departure.id].phase, 'airborne');
  assert.equal(shift.planes[arrival.id].phase, 'vacated');
  assert.equal(shift.conflicts, 0);
  runUntil(hard, late, touchdown - 15);
  assert(hard.command(late, departure.id, 'takeoff').text);
});

test('the game accepts a 28R takeoff and landing and scores the actual timing', () => {
  const tower = session('sfoSchedule@720+60');
  for (const [seed, expectedConflicts] of [
    [11, 0],
    [0, 1],
  ]) {
    const shift = tower.fresh('tower', seed);
    const arrival = shift.schedule.find((f) => f.flight === 'UAL3774');
    const departure = shift.schedule.find((f) => f.flight === 'SIA31');
    isolate(shift, [arrival.id, departure.id]);
    const touchdown = arrival.second - shift.clockStart;
    taxiToCharlie(tower, shift, departure.id, departure.due + 445);
    assert(tower.command(shift, departure.id, 'cross').text);
    runUntil(tower, shift, touchdown - 55);
    assert.equal(shift.planes[departure.id].phase, 'holding');
    assert(tower.command(shift, arrival.id, 'land').text);
    const late = structuredClone(shift);
    const tight = structuredClone(shift);
    assert(tower.command(shift, departure.id, 'takeoff').text);
    runUntil(tower, shift, touchdown + 60);
    assert.equal(shift.planes[arrival.id].phase, 'vacated');
    assert.equal(shift.conflicts, 0);
    runUntil(tower, tight, touchdown - 51);
    assert(tower.command(tight, departure.id, 'takeoff').text);
    runUntil(tower, tight, touchdown + 60);
    assert.equal(tight.conflicts, expectedConflicts);
    runUntil(tower, late, touchdown - 46);
    assert(tower.command(late, departure.id, 'takeoff').text);
    runUntil(tower, late, touchdown + 60);
    assert.equal(late.conflicts, 1);
    assert(late.score < shift.score);
  }
});

test('simultaneous parallel landings can pass separate intersections', () => {
  const tower = session('sfoSchedule@610+1');
  const shift = tower.fresh();
  const arrivals = shift.schedule.filter((f) =>
    ['ACA562', 'AAL2758'].includes(f.flight),
  );
  assert.equal(arrivals.length, 2);
  assert.equal(arrivals[0].second, arrivals[1].second);
  assert.notEqual(arrivals[0].rwy, arrivals[1].rwy);
  isolate(
    shift,
    arrivals.map((f) => f.id),
  );
  runUntil(tower, shift, Math.max(...arrivals.map((f) => f.due)));
  for (const f of arrivals) assert(tower.command(shift, f.id, 'land').text);
  runUntil(tower, shift, arrivals[0].second - shift.clockStart + 55);
  assert.equal(
    shift.events.filter((e) => e.text.startsWith('Touchdown')).length,
    2,
  );
  assert.equal(shift.conflicts, 0);
  assert(!shift.separationFailure);
});

test('the SFO day keeps the recorded chronology and selects minute-aligned windows', () => {
  assert.equal(defaultMission, base);
  const schedule = base.recordedSchedule;
  const fullDay = session('sfoSchedule@0+1440');
  const full = fullDay.fresh();
  assert.equal(full.total, 1068);
  const departures = full.schedule.filter((f) => !f.arrival);
  assert.equal(departures.length, 533);
  for (const flight of departures) {
    assert(fullDay.mission.fleet[flight.id].departureStand);
    assert(fullDay.mission.groundRoutes.get(flight.id)?.pushback.length > 1);
  }
  assert.equal(new Set(full.schedule.map((f) => f.id)).size, full.total);
  assert.equal(full.clockStart, -240);
  assert.equal(full.shiftDuration, 86_880);
  assert(full.schedule.every((f) => f.second >= 0 && f.second < 86_400));
  assert(full.schedule.every((f) => resolveAppearance(f.appearance)));
  assert(full.queue.every(([, , due]) => due >= 0 && due < full.shiftDuration));
  assert.deepEqual(
    schedule.presets.map(
      (p) => scheduleFlights(schedule, p.start, p.minutes).length,
    ),
    [11, 22, 47],
  );

  const left = session('sfoSchedule@1020+9').fresh();
  const right = session('sfoSchedule@1029+13').fresh();
  const combined = session('sfoSchedule@1020+22').fresh();
  const ids = (shift) => shift.schedule.map((f) => f.operation).sort();
  assert.deepEqual([...ids(left), ...ids(right)].sort(), ids(combined));
  assert(left.schedule.every((f) => f.second >= 61_200 && f.second < 61_740));
  assert.equal(left.clockStart, 60_960);
  assert.equal(left.shiftDuration, 1_020);
  assert.equal(session('sfoSchedule@120+1').fresh().total, 0);
  for (const id of [
    'sfoSchedule@0+0',
    'sfoSchedule@1439+2',
    'sfoSchedule@00+30',
    'sfoHistorical',
  ])
    assert.equal(resolveScenario(missions, id), undefined);
});

test('repeated and alphanumeric callsigns resolve to the current operation', () => {
  const tower = session('sfoSchedule@0+1440');
  const { schedule } = tower.fresh();
  const [arrival, departure] = schedule.filter(
    (f) => f.callsign === 'SKW 6277',
  );
  assert(arrival.arrival && !departure.arrival);
  const aircraft = {
    [arrival.id]: {
      ...arrival,
      phase: 'parked',
      groundHandoff: true,
    } as import('../types.ts').Aircraft,
    [departure.id]: {
      ...departure,
      phase: 'holding',
    } as import('../types.ts').Aircraft,
  };
  assert.notEqual(arrival.id, departure.id);
  assert.deepEqual(
    tower.parse(
      'SkyWest six two seven seven runway zero one left cleared for takeoff',
      aircraft,
    ),
    { id: departure.id, action: 'takeoff', runway: '01L' },
  );
  aircraft[arrival.id].phase = 'final';
  aircraft[arrival.id].groundHandoff = false;
  assert(
    tower.parse('SkyWest six two seven seven cleared to land', aircraft).error,
  );

  const flight = schedule.find((f) => f.callsign === 'CFG 6KJ');
  assert(flight);
  const scoped = {
    scenario: tower.mission.id,
    id: flight.id,
    rwy: flight.rwy,
    radio: flight.arrival ? 'visual' : 'departureCheckIn',
  };
  const cue = authorizeCue(scoped);
  assert.match(cue.text, /Condor six kilo juliett/i);
  assert.equal(
    authorizeCue({ ...scoped, scenario: 'sfoSchedule@120+1' }),
    null,
  );
  assert.equal(authorizeCue({ ...scoped, id: 'Condor 6KJ' }), null);
  const spoken = flight.arrival ? 'cleared to land' : 'cleared for takeoff';
  assert.equal(
    tower.parse(`Condor six kilo juliett runway ${flight.rwy} ${spoken}`, {
      [flight.id]: {
        ...flight,
        phase: flight.arrival ? 'final' : 'holding',
      } as import('../types.ts').Aircraft,
    }).id,
    flight.id,
  );
});

test('all 533 recorded departures retain the historical gate provenance and use representative routes', () => {
  const departures = base.recordedSchedule.flights.filter((f) => !f.arrival);
  assert.equal(departures.length, 533);
  const count = {};
  for (const f of departures) {
    const { match, gate } = f.departureGate;
    count[match] = (count[match] ?? 0) + 1;
    assert(f.departureStand);
    const route = createAirportGeometry(base.airport).groundDeparture(
      f.departureStand,
      f.rwy,
    );
    assert.equal(
      f.due,
      f.second -
        GATE_WAIT -
        Math.ceil(
          route.pushbackLength / PUSHBACK_SPEED +
            route.length / performanceFor(f.type, base.approach).taxi,
        ) -
        60,
    );
    if (match === 'unmatched') {
      assert.equal(gate, undefined);
      assert.equal(
        f.departureStand,
        ['01L', '28R'].includes(f.rwy) ? 'jetblue-stand' : 'united-stand',
      );
    } else {
      assert(f.departureStand.startsWith('concourse-' + gate[0].toLowerCase()));
    }
  }
  assert.deepEqual(count, {
    'flight-number': 498,
    'carrier-time-inferred': 23,
    unmatched: 12,
  });
  assert.equal(
    new Set(
      departures
        .filter((f) => f.departureGate.gate)
        .map((f) => f.departureStand),
    ).size,
    9,
  );
  for (const [flight, gate, match] of [
    ['UAL1336', 'F16', 'flight-number'],
    ['UAL1749', 'F13', 'flight-number'],
    ['UAL751J', 'F21', 'carrier-time-inferred'],
  ]) {
    assert.deepEqual(
      departures.find((f) => f.flight === flight).departureGate,
      { gate, match },
    );
  }
  assert(
    base.recordedSchedule.flights
      .filter((f) => f.arrival)
      .every((f) => !f.departureGate),
  );
});

test('a late crossing from Tango preserves the merge with an arrival from Echo in either update order', () => {
  const tower = session('sfoSchedule@1050+15');
  const start = tower.fresh();
  const ids = ['AAL2411', 'HVN98'].map(
    (flight) => start.schedule.find((f) => f.flight === flight).id,
  );
  isolate(start, ids);
  while (start.t < 880.75 && !start.finished) {
    for (const p of Object.values(start.planes)) {
      if (p.phase === 'final' && !p.clear)
        assert(tower.command(start, p.id, 'land').text);
      if (p.phase === 'vacated')
        assert(tower.command(start, p.id, 'handoffGround').text);
    }
    tower.step(start, 0.25);
  }
  const [american, vietnam] = ids.map((id) => start.planes[id]);
  assert.equal(american.crossingRequest, '28L');
  assert.equal(american.exitName, 'T');
  assert.equal(vietnam.phase, 'taxi');
  assert.equal(vietnam.exitName, 'E');
  const runs = [false, true].map((reverse) => {
    const shift = structuredClone(start);
    if (reverse)
      shift.planes = Object.fromEntries(
        Object.entries(shift.planes).toReversed(),
      );
    const [a, b] = ids.map((id) => shift.planes[id]);
    assert(tower.command(shift, a.id, 'cross', '28L').text);
    let gap = Infinity;
    while (!shift.finished && shift.moved !== 2) {
      if (a.phase === 'vacated')
        assert(tower.command(shift, a.id, 'handoffGround').text);
      tower.step(shift, 0.25);
      if (a.phase !== 'parked' && b.phase !== 'parked')
        gap = Math.min(gap, Math.hypot(a.x - b.x, a.z - b.z));
    }
    assert(gap >= SURFACE_SPACING - 0.1, String(gap));
    assert.equal(shift.conflicts, 0);
    assert.deepEqual([a.phase, b.phase], ['parked', 'parked']);
    return shift;
  });
  assert.deepEqual(runs[0], runs[1]);
});

test('an opposing pushback waits for the inbound aircraft to clear the shared Concourse A approach', () => {
  const tower = session('sfoSchedule@0+30');
  const s = tower.fresh();
  const [arrival, departure] = ['AIH286', 'AMX665'].map((f) =>
    s.schedule.find((p) => p.flight === f),
  );
  assert.equal(arrival.arrivalStand, departure.departureStand);
  // Request the push while the arrival is still approaching the two-way section.
  s.planes = {};
  s.queue = [
    [arrival.id, arrival.rwy, 0],
    [departure.id, departure.rwy, 437.6],
  ];
  while (!s.finished && s.t < 900) {
    tower.step(s, 0.1);
    const p = s.planes[arrival.id];
    if (p.phase === 'final' && !p.clear)
      assert(tower.command(s, p.id, 'land').text);
    if (p.phase === 'vacated')
      assert(tower.command(s, p.id, 'handoffGround').text);
    if (p.crossingRequest)
      assert(tower.command(s, p.id, 'cross', p.crossingRequest).text);
    if (p.phase !== 'parked') assert(!s.planes[departure.id]);
    if (s.planes[departure.id]?.phase === 'holding') break;
  }
  assert.equal(s.planes[arrival.id].phase, 'parked');
  assert.equal(s.planes[departure.id].phase, 'holding');
  assert.equal(s.conflicts, 0);
});
