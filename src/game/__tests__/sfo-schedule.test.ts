import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../session.ts';
import { defaultMission, missions } from '../missions.ts';
import { resolveScenario, scheduleFlights } from '../scenario.ts';
import { authorizeCue } from '../../server/voice.ts';
import { resolveAppearance } from '../fleet.ts';

const base = session('sfoSchedule').mission;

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
