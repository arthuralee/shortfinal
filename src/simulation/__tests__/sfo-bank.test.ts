import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import hashes from '../../../scripts/fleet/sha256.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sfo } from '../../airports/sfo/airport.ts';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { session } from '../../session/registry.ts';
import bankAssets from '../../airports/sfo/scenarios/sfo-bank-assets.json' with { type: 'json' };
import { authorizeCue } from '../../server/voice.ts';
import { sayCall } from '../../radio/phraseology/radio-performance.ts';
import { requireAppearance } from '../../aircraft/catalog.ts';
import { performanceFor } from '../../aircraft/performance.ts';
import { towerInstruction } from '../../radio/phraseology/controller-radio.ts';
import hour from '../../airports/sfo/scenarios/sfo-busy-hour.json' with { type: 'json' };
const scope = 'sfoSchedule@1020+60';
const tower = session(scope);
const sfoFresh = () => tower.fresh();
const sfoParse = tower.parse;
const schedule = sfoFresh().schedule;
const idFor = (callsign: string) =>
  schedule.find((row) => row.callsign === callsign).id;
const sfoStep = (s, dt) => session(s.mode).step(s, dt);
const sfoCommand = (s, ...args) => session(s.mode).command(s, ...args);
const sfoOccupied = (s, rwy) => session(s.mode).occupied(s, rwy);
const approachTime = (type: string) =>
  tower.mission.checkIn / performanceFor(type, tower.mission.approach).approach;

function until(s, t, dt = 0.25) {
  while (s.t < t && !s.finished) sfoStep(s, Math.min(dt, t - s.t));
}

test('recorded traffic keeps its strip times and full taxi queues defer departures', () => {
  const s = sfoFresh();
  assert.equal(s.clockStart, 16 * 3600 + 56 * 60);
  assert.equal(s.clockStart + s.shiftDuration, 18 * 3600 + 240);
  assert.equal(s.scheduleDate, hour.date);
  assert.equal(s.schedule.length, 76);
  for (const row of s.schedule) {
    const f = hour.operations.find((o) => o.operation === row.operation);
    assert.deepEqual(
      [
        row.rwy,
        row.type,
        row.flight,
        row.arrival,
        row.second,
        row.arrival ? row.from : row.to,
      ],
      [f.runway, f.type, f.flight, f.arrival, f.second, f.remote],
    );
    if (f.arrival)
      assert(s.clockStart + row.due >= f.second - approachTime(f.type) - 1e-7);
    else {
      const planned = tower.mission.recordedSchedule.flights.find(
        (f) => f.id === row.id,
      );
      assert.equal(row.due, Math.max(0, planned.due - s.clockStart));
      assert(tower.mission.fleet[row.id].departureStand);
    }
    until(s, row.due);
    const p = s.planes[row.id];
    if (!p) {
      assert(!row.arrival, 'arrivals still enter at the scheduled second');
      assert(
        s.queue.some(([id]) => id === row.id),
        'departure waits for its stand or pushback path',
      );
      continue;
    }
    if (p.arrival) {
      const {
        start: [x, z],
        end: [a, b],
      } = sfo.pavements[p.rwy];
      assert(
        Math.abs(p.motion.x - (Math.hypot(a - x, b - z) - 340) - 12038) < 1e-7,
      );
      assert(
        s.events.some(
          (e) => e.id === p.id && e.radio === 'visual' && e.t === row.due,
        ),
      );
    }
    assert.equal(p.clear, null);
  }
  until(s, s.shiftDuration);
  assert.equal(s.moved, 0);
  const missed = s.events.filter((e) => e.radio === 'goAround');
  assert.equal(new Set(missed.map((e) => e.id)).size, 41);
  const returns = Object.values(s.planes).filter((p) => p.returning);
  assert(returns.length > 0);
  assert.equal(missed.length, 41 + returns.length);
  for (const p of returns)
    assert.equal(missed.filter((e) => e.id === p.id).length, 2);
  assert.equal(Object.keys(s.planes).length + s.queue.length, 76);
  assert(
    s.queue.length > 0,
    'uncleared departure queues stay within the modeled pavement',
  );
  for (const runway of ['01L', '01R', '28L', '28R']) {
    const stopped = Object.values(s.planes).filter(
      (p) => p.rwy === runway && !p.arrival,
    );
    assert(
      stopped.every(
        (p) =>
          ['holding', 'holdingCross'].includes(p.phase) ||
          p.controller ===
            (['gate', 'pushing'].includes(p.phase) ? 'ramp' : 'ground'),
      ),
    );
    assert.equal(
      new Set(stopped.map((p) => [p.x.toFixed(1), p.z.toFixed(1)].join(',')))
        .size,
      stopped.length,
    );
  }
});

test('all 76 controller and pilot slots, with distinct suffixes and assigned directions', () => {
  const s = sfoFresh();
  const planes = Object.fromEntries(
    s.schedule.map((f) => [
      f.id,
      { ...f, phase: f.arrival ? 'final' : 'holding' },
    ]),
  );
  for (const row of s.schedule) {
    const { id, rwy } = row,
      action = row.arrival ? 'land' : 'takeoff';
    const tx = authorizeCue({
      scenario: scope,
      station: 'tower',
      id,
      action,
      rwy,
    });
    assert(
      tx &&
        authorizeCue({
          scenario: scope,
          id,
          radio: row.arrival ? 'visual' : 'departureCheckIn',
          rwy,
        }),
    );
    for (const wrong of ['01L', '01R', '28L', '28R'].filter((r) => r !== rwy)) {
      assert.equal(
        authorizeCue({
          station: 'tower',
          scenario: scope,
          id,
          action,
          rwy: wrong,
        }),
        null,
      );
      const checkIn = authorizeCue({
        scenario: scope,
        id,
        radio: row.arrival ? 'visual' : 'departureCrossingCheckIn',
        ...(row.arrival ? {} : { cause: 'departure-crossing' }),
        rwy: wrong,
      });
      const route = tower.mission.groundRoutes.get(id);
      if (route?.crossings.some((crossing) => crossing.runway === wrong))
        assert(checkIn);
      else assert.equal(checkIn, null);
    }
    assert.deepEqual(
      sfoParse(
        sayCall(row.callsign) + ' ' + towerInstruction(row, action, sfo),
        planes,
      ),
      { id, action, runway: row.rwy },
    );
  }
  assert(sfoParse('United 751J runway 01R cleared for takeoff', planes).error);
  assert.equal(
    sfoParse('UAL751J runway 01L cleared for takeoff', planes).id,
    idFor('UAL 751J'),
  );
});

test('both 01 directions taxi to a stop, line up, roll, climb and transfer', () => {
  for (const callsign of ['SAS 936', 'UAL 751J']) {
    const id = idFor(callsign);
    const s = sfoFresh();
    const due = s.schedule.find((f) => f.id === id).due;
    s.queue = s.queue.filter(([flight]) => flight === id);
    until(s, due);
    const p = s.planes[id],
      start = [p.x, p.z];
    assert.equal(p.phase, 'gate');
    until(s, due + 10);
    assert.equal(p.phase, 'pushing');
    while (s.t < due + 100 && p.phase === 'pushing') sfoStep(s, 0.25);
    assert.equal(p.phase, 'taxiIn');
    assert(!s.events.some((e) => e.id === id && e.radio));
    assert(sfoCommand(s, id, 'takeoff').error);
    while (s.t < due + 420 && p.phase !== 'holding') sfoStep(s, 0.25);
    assert.equal(p.phase, 'holding');
    assert(Math.hypot(p.x - start[0], p.z - start[1]) > 79);
    const initialCalls = s.events.filter((e) => e.id === id && e.radio);
    assert.equal(initialCalls.length, 1);
    const checkIn = initialCalls[0];
    assert.equal(checkIn.radio, 'departureCheckIn');
    const runway = callsign === 'SAS 936' ? 'zero one right' : 'zero one left';
    assert.equal(
      checkIn.text,
      `San Francisco Tower, ${sayCall(callsign)}, holding short of runway ${runway}.`,
    );
    const spoken = authorizeCue({
      scenario: scope,
      id,
      radio: checkIn.radio,
      rwy: checkIn.rwy,
    });
    assert.equal(spoken.style, 'checkIn');
    assert.equal(spoken.text, checkIn.text.replaceAll(',', ''));
    assert.equal(
      sfoCommand(s, id, 'hold').text,
      `Holding short ${runway}, ${sayCall(callsign)}.`,
    );
    assert(sfoCommand(s, id, 'lineup').text);
    until(s, s.t + 24);
    assert.equal(p.phase, 'lined');
    assert.equal(p.motion.z, 0);
    assert(sfoOccupied(s, p.rwy));
    const z = p.z;
    assert(sfoCommand(s, id, 'takeoff').text);
    const { rotation, takeoffAccel } = p.motion.perf;
    until(s, s.t + rotation / takeoffAccel + 10);
    assert.equal(p.phase, 'airborne');
    assert(p.z < z - 700);
    assert(sfoCommand(s, id, 'handoff').text);
    assert.equal(s.moved, 1);
  }
});

test('all 76 assignments resolve to independently verified geometry and paint', () => {
  assert.equal(Object.keys(bankAssets).length, 76);
  const files = new Set();
  for (const strip of schedule) {
    const asset = bankAssets[strip.flight];
    assert.deepEqual(requireAppearance(strip.type, asset), strip.appearance);
    files.add('equipment/' + asset.equipment + '.glb');
    files.add('liveries/' + asset.livery + '.webp');
  }
  assert.equal(files.size, 58);
  for (const file of files) {
    const bytes = readFileSync('public/models/' + file);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      hashes[file],
    );
    assert.deepEqual(readFileSync('dist/client/models/' + file), bytes);
  }
  assert.equal(bankAssets.UAL507.equipment, 'b772-ge90');
  assert.equal(bankAssets.UAL948.equipment, 'b772-pw4000');
  assert.equal(bankAssets.SKW4632.livery, 'unitedexpress-e75l');
  assert.match(sayCall('SKW 4632'), /^SkyWest /);
  for (const invalid of [
    null,
    { equipment: 'b738-scimitar' },
    { equipment: 'a321', livery: 'aca-a321' },
    { equipment: 'b738-scimitar', livery: 'aca-a321' },
    { equipment: '../bad', livery: 'ual-b738' },
  ])
    assert.throws(() => requireAppearance('B738', invalid));
});

test('Tower can issue both a crossing and a takeoff clearance even with traffic present', () => {
  const s = sfoFresh();
  const arrival = idFor('ACA 743'),
    takeoff = idFor('SAS 936');
  s.queue = s.queue.filter(([id]) => id === arrival || id === takeoff);
  until(s, 160);
  assert(sfoCommand(s, arrival, 'land').text);
  until(s, 445);
  assert.equal(s.planes[arrival].phase, 'holdingCross');
  assert(sfoCommand(s, takeoff, 'takeoff').text);
  assert(sfoCommand(s, arrival, 'cross', '28L').text);
  assert(sfoOccupied(s, '28L'));
});

test('a departure for 28R checks in at Charlie and crosses only on a tower clearance', () => {
  const s = sfoFresh();
  const departure = idFor('UAL 1749');
  const arrival = s.schedule.find((row) => row.arrival && row.rwy === '28L').id;
  s.queue = [[departure, '28R', 1]];
  const { lane, worldToLocal } = createAirportGeometry(sfo);
  for (const rwy of ['01L', '01R', '28L']) {
    while (s.t < 325 && s.planes[departure]?.holdShortRunway !== rwy)
      sfoStep(s, 0.05);
    assert.equal(s.planes[departure].holdShortRunway, rwy);
    if (rwy !== '28L') assert(sfoCommand(s, departure, 'cross', rwy).text);
  }
  const p = s.planes[departure];
  s.queue = [[arrival, '28L', s.t + 1]];
  until(s, s.t + 2, 0.05);
  const runway = lane('28L');
  s.planes[arrival].motion.x = runway.threshold + 1700;
  assert(sfoCommand(s, arrival, 'land').text);
  until(s, s.t + 4, 0.05);
  assert.equal(p.phase, 'holdingCross');
  assert.equal(p.controller, 'ground');
  assert.equal(p.crossingRequest, '28L');
  assert.equal(p.holdShortRunway, '28L');
  assert(worldToLocal(runway, [p.x, p.z])[1] >= sfo.layout.clear);
  assert(!sfoOccupied(s, '28L'));
  const concurrent = structuredClone(s);
  assert(sfoCommand(concurrent, departure, 'cross').text);

  assert(sfoCommand(s, arrival, 'around').text);
  const position = [p.x, p.z];
  until(s, s.t + 11, 0.05);
  assert.deepEqual([p.x, p.z], position);
  assert.equal(p.phase, 'holdingCross');
  assert(sfoCommand(s, departure, 'takeoff').error);
  assert(sfoCommand(s, departure, 'cross', '28R').error);
  assert(sfoCommand(s, departure, 'cross').text);
  assert.equal(p.crossingRunway, '28L');
  assert(sfoOccupied(s, '28L'));
  until(s, s.t + 65, 0.05);
  assert.equal(p.phase, 'holding');
  assert.equal(p.controller, 'tower');
  assert(worldToLocal(runway, [p.x, p.z])[1] <= -sfo.layout.clear);
  assert(!sfoOccupied(s, '28L'));
  assert.deepEqual(
    s.events
      .filter(
        (event) =>
          event.id === departure &&
          ['departureCheckIn', 'departureCrossingCheckIn'].includes(
            event.radio ?? '',
          ),
      )
      .map((event) => event.rwy),
    ['01L', '01R', '28L', '28R'],
  );
  const crossingCalls = s.events.filter(
    (event) =>
      event.radio === 'departureCrossingCheckIn' && event.id === departure,
  );
  assert.equal(crossingCalls.length, 3);
  assert.match(
    crossingCalls[0].text,
    /holding short of runway zero one left, request crossing/i,
  );
  assert.match(
    crossingCalls[1].text,
    /holding short of runway zero one right, request crossing/i,
  );
});

for (const [rwy, departure] of [
  ['01R', idFor('SAS 936')],
  ['01L', idFor('UAL 751J')],
]) {
  test(
    rwy +
      ' accepts takeoff as soon as the landing rollout clears its intersection',
    () => {
      const s = sfoFresh();
      const arrival = idFor('ACA 743');
      s.queue = s.queue
        .filter(([id]) => id === arrival || id === departure)
        .map(([id, runway, due]) => [id, runway, id === departure ? 1 : due]);
      until(s, 160);
      assert(sfoCommand(s, arrival, 'land').text);
      until(s, 330);
      assert.equal(s.planes[arrival].phase, 'rolling');
      assert(!sfoOccupied(s, rwy));

      for (let i = 0; i < 800 && !sfoOccupied(s, rwy); i++) sfoStep(s, 0.05);
      assert(sfoOccupied(s, rwy));
      for (let i = 0; i < 150 && sfoOccupied(s, rwy); i++) {
        sfoStep(s, 0.05);
      }
      assert(!sfoOccupied(s, rwy));
      assert.equal(s.planes[arrival].phase, 'rolling');
      assert(sfoOccupied(s, '28R'));
      assert(sfoCommand(s, departure, 'takeoff').text);
      until(s, 415);
      assert.equal(s.planes[departure].phase, 'airborne');
      assert(!s.separationFailure);
    },
  );
}

function spaceArrivals(s, id) {
  const { second, type } = s.schedule.find((row) => row.id === id);
  const checkIn = second - s.clockStart - approachTime(type) + 40;
  s.queue = s.queue.map(([flight, runway, due]) => [
    flight,
    runway,
    id === flight ? checkIn : due,
  ]);
  return checkIn;
}

test('arrivals pick another exit when the first exit is in use', () => {
  const s = sfoFresh();
  const first = idFor('ACA 743'),
    second = idFor('UAL 1577');
  until(s, spaceArrivals(s, second), 0.05);
  assert(sfoCommand(s, first, 'land').text);
  assert(sfoCommand(s, second, 'land').text);
  until(s, 485, 0.05);
  assert.equal(s.planes[first].phase, 'holdingCross');
  assert.equal(s.planes[second].phase, 'holdingCross');
  assert.equal(s.planes[first].exitName, 'T');
  assert.equal(s.planes[second].exitName, 'D');
  assert(!s.separationFailure);
});

test('arrivals on the two 28s prefer different exits while both are taxiing out', () => {
  const s = sfoFresh();
  const first = idFor('UAL 1243'),
    second = idFor('ACA 743');
  until(s, 160, 0.05);
  assert(sfoCommand(s, first, 'land').text);
  assert(sfoCommand(s, second, 'land').text);
  until(s, 266, 0.05);
  assert(sfoCommand(s, first, 'exit', 'T').text);
  until(s, 410, 0.05);
  const left = s.planes[first],
    right = s.planes[second];
  assert.equal(left.phase, 'vacated');
  assert.equal(right.phase, 'holdingCross');
  assert.equal(left.exitName, 'T');
  assert.equal(right.exitName, 'D');
  assert(!s.separationFailure);
});

test('shared exits keep arrivals separated with a named clearance or when both exits are in use', () => {
  const first = idFor('ACA 743'),
    second = idFor('UAL 1577'),
    third = idFor('UAL 2862');
  for (const named of [true, false]) {
    const s = tower.fresh(),
      follower = named ? second : third;
    s.queue = s.queue.filter(([id]) => [first, second, follower].includes(id));
    until(s, spaceArrivals(s, second), 0.05);
    assert(sfoCommand(s, first, 'land').text);
    assert(sfoCommand(s, second, 'land').text);
    if (named) {
      until(s, 425, 0.05);
      const clearance = tower.parse('United 1577 exit at Tango', s.planes);
      assert.deepEqual(clearance.actions, [{ action: 'exit', exit: 'T' }]);
      assert.match(
        tower.clearance(s, clearance.id, clearance.actions).text,
        /^Tango, United/,
      );
    } else {
      until(s, 485, 0.05);
      assert.equal(s.planes[second].phase, 'holdingCross');
      assert.equal(s.planes[second].exitName, 'D');
      assert(sfoCommand(s, follower, 'land').text);
      until(s, 632, 0.05);
    }
    const lead = s.planes[first],
      trail = s.planes[follower];
    assert.equal(lead.phase, 'holdingCross');
    const separated = () => {
      assert(!s.separationFailure);
      if (lead.phase !== 'parked')
        assert(Math.hypot(lead.x - trail.x, lead.z - trail.z) >= 79.9);
    };
    const stop = s.t + 100;
    while (s.t < stop) {
      sfoStep(s, 0.05);
      separated();
    }
    assert.equal(lead.exitName, 'T');
    assert.equal(trail.exitName, 'T');
    assert.equal(trail.phase, 'vacated');
    assert(trail.groundSpeed < 0.01, 'follower waits behind the stopped lead');
    assert(sfoCommand(s, first, 'cross', '28L').text);
    for (let i = 0; i < 800 && trail.phase !== 'holdingCross'; i++) {
      sfoStep(s, 0.05);
      separated();
    }
    assert.equal(trail.phase, 'holdingCross');
  }
});

test('a full shift can complete with player-sequenced runway clearances', () => {
  const s = sfoFresh();
  const { lane, worldToLocal } = createAirportGeometry(sfo);
  function transverse(a: string, b: string) {
    if (lane(a).pavement === lane(b).pavement) return false;
    const { start, end } = sfo.pavements[lane(a).pavement];
    const [x0, z0] = worldToLocal(lane(b), start);
    const [x1, z1] = worldToLocal(lane(b), end);
    if (z0 * z1 > 0 || z0 === z1) return false;
    const x = x0 + ((x1 - x0) * z0) / (z0 - z1);
    return x >= 0 && x <= lane(b).len;
  }
  function waitForTraffic(p, planes) {
    const rwy = p.holdShortRunway ?? p.rwy;
    if (sfoOccupied(s, rwy)) return true;
    return planes.some((o) => {
      if (o === p) return false;
      const intersects = transverse(o.rwy, rwy);
      if (o.phase === 'final') {
        const untilTouchdown =
          (o.motion.x - lane(o.rwy).threshold) / o.motion.spd;
        const time =
          o.rwy === rwy ? (p.holdShortRunway ? 28 : 55) : intersects ? 35 : 0;
        return untilTouchdown < time;
      }
      return (
        intersects &&
        ['turning', 'rolling', 'crossing', 'exiting'].includes(o.phase)
      );
    });
  }
  while (!s.finished) {
    const planes = Object.values(s.planes).sort(
      (a, b) =>
        Number(b.arrival && !!b.crossingRequest) -
        Number(a.arrival && !!a.crossingRequest),
    );
    for (const p of planes) {
      const action = {
        final: 'land',
        holding: 'takeoff',
        holdingCross:
          p.controller === 'tower' || p.crossingRequest ? 'cross' : undefined,
        vacated: 'handoffGround',
        airborne: 'handoff',
        goaround: 'handoff',
      }[p.phase];
      if (['takeoff', 'cross'].includes(action) && waitForTraffic(p, planes))
        continue;
      if (action && !(p.phase === 'final' && p.clear))
        sfoCommand(s, p.id, action);
    }
    for (let i = 0; i < 10; i++) sfoStep(s, 0.05);
  }
  assert.equal(s.separationFailure, undefined);
  assert.equal(s.conflicts, 0);
  assert.equal(s.moved, s.total);
  assert(
    Object.values(s.planes).every((p) => p.arrival || p.phase === 'departed'),
  );
  assert.equal(s.planes[idFor('FFT 4157')].phase, 'parked');
  assert.equal(s.planes[idFor('UAL 1243')].phase, 'parked');
});
