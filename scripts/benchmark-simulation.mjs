import assert from 'node:assert/strict';
import { createAirportGeometry } from '../src/airports/geometry.ts';
import { session } from '../src/session/registry.ts';
import { createTower } from '../src/simulation/tower.ts';

const tickSeconds = 0.05;
const clearance =
  'Singapore three two, runway two eight right, cleared to land';

export function percentile(samples, rank) {
  assert(samples.length > 0, 'Expected benchmark samples');
  return [...samples].sort((a, b) => a - b)[
    Math.ceil(samples.length * rank) - 1
  ];
}

function measure(run, warmup, count) {
  for (let i = 0; i < warmup; i++) run();
  const samples = [];
  for (let i = 0; i < count; i++) {
    const start = process.threadCpuUsage();
    run();
    const elapsed = process.threadCpuUsage(start);
    samples.push((elapsed.user + elapsed.system) / 1000);
  }
  return {
    p50CpuMs: percentile(samples, 0.5),
    p95CpuMs: percentile(samples, 0.95),
  };
}

function denseTraffic(count) {
  const practice = session('sfoPacific');
  const mission = practice.mission;
  const opening = practice.fresh();
  const arrival = opening.planes['SINGAPORE 32'];
  const departure = Object.values(opening.planes).find(
    (p) => p.phase === 'gate',
  );
  assert(
    arrival && departure,
    'Expected the Practice arrival and gate departure',
  );
  const { lane, localToWorld } = createAirportGeometry(mission.airport);
  const assignments = new Map(mission.assignments);
  const groundRoutes = new Map(mission.groundRoutes);
  const shift = practice.fresh();
  shift.planes = { [arrival.id]: arrival };
  shift.queue = [];
  for (let i = 1; i < count; i++) {
    const air = i % 2 === 0;
    const p = structuredClone(air ? arrival : departure);
    p.id = 'BENCH-' + i;
    p.callsign = 'JETBLUE ' + (1000 + i);
    p.due = 0;
    shift.planes[p.id] = p;
    const runway = lane(p.rwy);
    const row = Math.floor(i / 20);
    const column = Math.floor((i % 20) / 2);
    if (air) {
      p.motion.x += 270 + 240 * column;
      p.motion.z = 220 * row;
    } else {
      p.phase = 'taxiIn';
      p.motion.x = runway.len + 850 + 190 * column;
      p.motion.z = 1000 + 190 * row;
      p.motion.heading = -Math.PI / 2;
      p.motion.route = [[p.motion.x, p.motion.z - 440]];
      assignments.set(p.id, p.rwy);
      groundRoutes.set(p.id, mission.groundRoutes.get(departure.id));
    }
    [p.x, p.z] = localToWorld(runway, [p.motion.x, p.motion.z]);
  }
  return {
    tower: createTower({ ...mission, assignments, groundRoutes }),
    shift,
  };
}

function heapBytes() {
  globalThis.gc();
  return process.memoryUsage().heapUsed;
}

function fullDayMemory() {
  const tower = session('sfoSchedule@0+1440');
  const shift = tower.fresh();
  tower.activate(shift);
  const samples = [];
  const retireAdmissions = () => {
    for (const p of Object.values(shift.planes)) {
      if (p.phase === 'parked') continue;
      p.phase = 'parked';
      p.motion.route = [];
    }
  };
  const sample = (hours) =>
    samples.push({
      hours,
      heapUsedBytes: heapBytes(),
      retainedAircraft: Object.keys(shift.planes).length,
      queuedAircraft: shift.queue.length,
    });
  retireAdmissions();
  sample(0);
  for (const hours of [6, 12, 18, 24]) {
    const target = hours === 24 ? shift.shiftDuration : hours * 3600;
    // Walk the recorded admission times and retire each admission to isolate schedule and history retention.
    while (
      shift.queue.length &&
      shift.queue[0][2] <= target &&
      !shift.finished
    ) {
      const due = shift.queue[0][2];
      const queued = shift.queue.length;
      shift.t = Math.max(shift.t, due - tickSeconds);
      tower.step(shift, tickSeconds);
      assert(!shift.separationFailure, 'Dense admissions failed separation');
      if (shift.t >= due)
        assert(shift.queue.length < queued, 'Recorded admissions stalled');
      retireAdmissions();
    }
    if (!shift.finished && shift.t < target) {
      shift.t = target - tickSeconds;
      tower.step(shift, tickSeconds);
    }
    sample(hours);
  }
  assert(
    shift.finished && !shift.queue.length,
    'Expected to traverse the whole recorded day',
  );
  return { scheduledAircraft: shift.schedule.length, samples };
}

export function benchmarkSimulation() {
  const day = fullDayMemory();
  const ticks = {};
  for (const count of [10, 50, 100]) {
    const { tower, shift } = denseTraffic(count);
    ticks[count] = measure(() => tower.step(shift, tickSeconds), 40, 120);
    assert(!shift.finished, 'Benchmark traffic must stay active');
    assert.equal(shift.recording.ticks, 160);
    assert.equal(
      Object.values(shift.planes).filter((p) =>
        ['final', 'taxiIn'].includes(p.phase),
      ).length,
      count,
    );
  }
  const { tower, shift } = denseTraffic(50);
  const parse = () => tower.parse(clearance, shift.planes);
  const preview = () => tower.previewReadback(shift, clearance);
  assert.equal(parse().action, 'land');
  assert.equal(preview()?.radio, 'land');
  return {
    ticks,
    radio: {
      parse: measure(parse, 30, 100),
      preview: measure(preview, 30, 100),
    },
    day,
  };
}
