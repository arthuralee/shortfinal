import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../session.ts';
import { defaultMission, missions } from '../missions.ts';
import {
  resolveScenario,
  scheduleFlights,
  scheduleWindowId,
} from '../scenario.ts';
import { authorizeCue } from '../../server/voice.ts';
import { resolveAppearance } from '../fleet.ts';
import { controllerTransmission } from '../../radio/controller-radio.ts';

const base = session('sfoSchedule').mission;
const hard = session('sfoSchedule@630+30');

function runUntil(tower, shift, time) {
  while (shift.t < time && !shift.finished)
    tower.step(shift, Math.min(0.05, time - shift.t));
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
      assert.equal(shift.clockStart + flight.due, original.due, label);
    }
  }
});

test('all recorded same-runway arrivals have room for the modeled rollout', () => {
  const arrivals = base.recordedSchedule.flights.filter((f) => f.arrival);
  const previous = new Map<string, number>();
  for (const flight of arrivals) {
    const approachTime = base.checkIn / base.approach;
    const simulatedTime = flight.due + approachTime;
    assert(simulatedTime >= flight.second - 1e-7);
    assert(
      simulatedTime - (previous.get(flight.rwy) ?? -Infinity) >= 60 - 1e-7,
    );
    previous.set(flight.rwy, simulatedTime);
  }
  const lead = arrivals.find((f) => f.flight === 'SKW5831');
  const follower = arrivals.find((f) => f.flight === 'UAL1668');
  assert.equal(follower.rwy, lead.rwy);
  assert.equal(follower.second - lead.second, 14);
  assert.equal(follower.due - lead.due, 60);

  const shift = hard.fresh();
  shift.queue = shift.queue.filter(
    ([id]) => id === lead.id || id === follower.id,
  );
  for (const [, , due] of [...shift.queue]) {
    runUntil(hard, shift, due);
    const checkIn = shift.events.find(
      (e) => e.radio === 'visual' && e.t === due,
    );
    assert(hard.command(shift, checkIn.id, 'land').text);
  }
  runUntil(hard, shift, 540);
  assert.equal(
    shift.events.filter((e) => e.text === 'Touchdown runway 28L.').length,
    2,
  );
  assert.equal(shift.conflicts, 0);
});

test('the recorded UAL573 departure waits for Tower at Charlie', () => {
  const shift = hard.fresh();
  const flight = shift.schedule.find((f) => f.flight === 'UAL573');
  shift.queue = shift.queue.filter(([id]) => id === flight.id);
  runUntil(hard, shift, flight.due + 60);
  const p = shift.planes[flight.id];
  assert.equal(p.phase, 'holdingCross');
  const { cue, text } = controllerTransmission(
    p,
    'cross',
    undefined,
    hard.mission.id,
  );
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
  runUntil(hard, shift, flight.due + 130);
  assert.equal(p.phase, 'holding');
  assert(!hard.occupied(shift, '28L'));
  assert.equal(
    shift.events.filter(
      (e) => e.id === p.id && e.radio === 'departureCheckIn' && e.rwy === '28R',
    ).length,
    1,
  );
});

test('UAL2842 can clear the intersection ahead of SKW5831 with time to spare', () => {
  const shift = hard.fresh();
  const arrival = shift.schedule.find((f) => f.flight === 'SKW5831');
  const departure = shift.schedule.find((f) => f.flight === 'UAL2842');
  shift.queue = shift.queue.filter(
    ([id]) => id === arrival.id || id === departure.id,
  );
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
  const shift = tower.fresh();
  const arrival = shift.schedule.find((f) => f.flight === 'ACA741');
  const departure = shift.schedule.find((f) => f.flight === 'SIA31');
  shift.queue = shift.queue.filter(
    ([id]) => id === arrival.id || id === departure.id,
  );
  const touchdown = arrival.second - shift.clockStart;
  runUntil(tower, shift, departure.due + 21.25);
  assert.equal(shift.planes[departure.id].phase, 'holdingCross');
  assert(tower.command(shift, departure.id, 'cross').text);
  runUntil(tower, shift, touchdown - 46);
  assert.equal(shift.planes[departure.id].phase, 'holding');
  assert(tower.command(shift, arrival.id, 'land').text);
  assert(tower.command(shift, departure.id, 'takeoff').text);
  runUntil(tower, shift, touchdown + 60);
  assert.equal(shift.planes[arrival.id].phase, 'vacated');
  assert.equal(shift.conflicts, 0);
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
  shift.queue = shift.queue.filter(([id]) => arrivals.some((f) => f.id === id));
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
  const full = session('sfoSchedule@0+1440').fresh();
  assert.equal(full.total, 1068);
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
    [arrival.id]: { ...arrival, phase: 'parked', groundHandoff: true },
    [departure.id]: { ...departure, phase: 'holding' },
  };
  assert.notEqual(arrival.id, departure.id);
  assert.deepEqual(
    tower.parse(
      'SkyWest six two seven seven runway zero one left cleared for takeoff',
      aircraft,
    ),
    { id: departure.id, action: 'takeoff' },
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
      [flight.id]: { ...flight, phase: flight.arrival ? 'final' : 'holding' },
    }).id,
    flight.id,
  );
});
