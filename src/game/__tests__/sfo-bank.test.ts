import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import hashes from '../../../scripts/fleet/sha256.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SFO_RUNWAYS } from '../sfo.ts';
import { session } from '../session.ts';
import { bank } from '../sfo-config.ts';
import { BANK_MODE, bankFlights, bankAssets } from '../sfo-bank.ts';
import { authorizeCue } from '../../server/voice.ts';
import { sayCall } from '../../radio/radio-performance.ts';
import { sfo } from '../sfo-config.ts';
import { requireAppearance } from '../fleet.ts';
import { towerInstruction } from '../../radio/controller-radio.ts';
import hour from '../data/sfo-busy-hour.json' with { type: 'json' };
const sfoFresh = (id) => session(id).fresh();
const sfoParse = session(bank.id).parse;
const sfoStep = (s, dt) => session(s.mode).step(s, dt);
const sfoCommand = (s, ...args) => session(s.mode).command(s, ...args);
const sfoOccupied = (s, rwy) => session(s.mode).occupied(s, rwy);

function until(s, t) {
  while (s.t < t && !s.finished) sfoStep(s, Math.min(0.25, t - s.t));
}

test('recorded traffic keeps its timing and full taxi queues defer departures without automatic clearances', () => {
  const s = sfoFresh(BANK_MODE);
  assert.equal(s.clockStart, 16 * 3600 + 57 * 60);
  assert.equal(s.clockStart + s.shiftDuration, 18 * 3600 + 180);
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
    assert.equal(
      s.clockStart + row.due,
      f.second - (f.arrival ? 12038 / 64 : 90),
    );
    until(s, row.due);
    const p = s.planes[row.id];
    if (!p) {
      assert(!row.arrival, 'arrivals still enter at the scheduled second');
      assert(
        s.queue.some(([id]) => id === row.id),
        'departure waits for paved queue space',
      );
      continue;
    }
    if (p.arrival) {
      const {
        start: [x, z],
        end: [a, b],
      } = SFO_RUNWAYS[p.rwy];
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
  assert.equal(s.events.filter((e) => e.radio === 'goAround').length, 41);
  assert.equal(Object.keys(s.planes).length + s.queue.length, 76);
  assert(
    s.queue.length > 0,
    'uncleared departure queues stay within the modeled pavement',
  );
  for (const runway of ['01L', '01R', '28L', '28R']) {
    const stopped = Object.values(s.planes).filter(
      (p) => p.rwy === runway && !p.arrival,
    );
    assert.equal(
      new Set(stopped.map((p) => p.departureSlot)).size,
      stopped.length,
    );
  }
});

test('all 76 controller and pilot slots, with distinct suffixes and assigned directions', () => {
  const s = sfoFresh(BANK_MODE);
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
      scenario: BANK_MODE,
      station: 'tower',
      id,
      action,
      rwy,
    });
    assert(
      tx &&
        authorizeCue({
          scenario: BANK_MODE,
          id,
          radio: row.arrival ? 'visual' : 'departureCheckIn',
          rwy,
        }),
    );
    for (const wrong of ['01L', '01R', '28L', '28R'].filter((r) => r !== rwy)) {
      assert.equal(
        authorizeCue({
          station: 'tower',
          scenario: BANK_MODE,
          id,
          action,
          rwy: wrong,
        }),
        null,
      );
      assert.equal(
        authorizeCue({
          scenario: BANK_MODE,
          id,
          radio: row.arrival ? 'visual' : 'departureCheckIn',
          rwy: wrong,
        }),
        null,
      );
    }
    assert.deepEqual(
      sfoParse(sayCall(id) + ' ' + towerInstruction(row, action, sfo), planes),
      { id, action },
    );
  }
  assert(sfoParse('United 751J runway 01R cleared for takeoff', planes).error);
  assert.equal(
    sfoParse('UAL751J runway 01L cleared for takeoff', planes).id,
    'UAL 751J',
  );
});

test('both 01 directions taxi to a stop, line up, roll, climb and transfer', () => {
  for (const id of ['SAS 936', 'UAL 751J']) {
    const s = sfoFresh(BANK_MODE);
    const due = s.schedule.find((f) => f.id === id).due;
    until(s, due);
    const p = s.planes[id],
      start = [p.x, p.z];
    assert.equal(p.phase, 'taxiIn');
    assert(!s.events.some((e) => e.id === id && e.radio));
    assert(sfoCommand(s, id, 'takeoff').error);
    until(s, due + 20);
    assert.equal(p.phase, 'holding');
    assert(Math.hypot(p.x - start[0], p.z - start[1]) > 79);
    const initialCalls = s.events.filter((e) => e.id === id && e.radio);
    assert.equal(initialCalls.length, 1);
    const checkIn = initialCalls[0];
    assert.equal(checkIn.radio, 'departureCheckIn');
    const runway = id === 'SAS 936' ? 'zero one right' : 'zero one left';
    assert.equal(
      checkIn.text,
      `San Francisco Tower, ${sayCall(id)}, holding short of runway ${runway}.`,
    );
    const spoken = authorizeCue({
      scenario: BANK_MODE,
      id,
      radio: checkIn.radio,
      rwy: checkIn.rwy,
    });
    assert.equal(spoken.style, 'checkIn');
    assert.equal(spoken.text, checkIn.text.replaceAll(',', ''));
    assert.equal(
      sfoCommand(s, id, 'hold').text,
      `Holding short ${runway}, ${sayCall(id)}.`,
    );
    assert(sfoCommand(s, id, 'lineup').text);
    until(s, due + 45);
    assert.equal(p.phase, 'lined');
    assert.equal(p.motion.z, 0);
    assert(sfoOccupied(s, p.rwy));
    const z = p.z;
    assert(sfoCommand(s, id, 'takeoff').text);
    until(s, due + 75);
    assert.equal(p.phase, 'airborne');
    assert(p.z < z - 700);
    assert(sfoCommand(s, id, 'handoff').text);
    assert.equal(s.moved, 1);
  }
});

test('all 76 assignments resolve to independently verified geometry and paint', () => {
  assert.equal(Object.keys(bankAssets).length, 76);
  const files = new Set();
  for (const { strip } of bankFlights) {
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

test('an 01 departure and a crossing of 28L cannot take conflicting clearances', () => {
  const s = sfoFresh(BANK_MODE);
  until(s, 100);
  const arrival = 'ACA 743',
    departure = 'SAS 936';
  assert(sfoCommand(s, arrival, 'land').text);
  until(s, 234);
  assert.match(sfoCommand(s, departure, 'takeoff').error, /intersecting/);
  until(s, 385);
  assert.equal(s.planes[arrival].phase, 'holdingCross');
  const alternate = structuredClone(s);
  assert(sfoCommand(s, departure, 'takeoff').text);
  assert(sfoCommand(s, arrival, 'cross', '28L').error);
  assert(sfoCommand(alternate, arrival, 'cross', '28L').text);
  assert(sfoCommand(alternate, departure, 'takeoff').error);
  until(alternate, 410);
  assert.equal(alternate.planes[arrival].crossedRunway, '28L');
  assert(sfoCommand(alternate, departure, 'takeoff').text);
});

test('full shift with prompt clearances services all departures and keeps late arrivals playable', () => {
  const s = sfoFresh(BANK_MODE);
  while (!s.finished) {
    for (const p of Object.values(s.planes)) {
      const action = {
        final: 'land',
        holding: 'takeoff',
        vacated: 'handoffGround',
        airborne: 'handoff',
        goaround: 'handoff',
      }[p.phase];
      if (action && !(p.phase === 'final' && p.clear))
        sfoCommand(s, p.id, action);
    }
    for (let i = 0; i < 10; i++) sfoStep(s, 0.05);
  }
  assert(!s.collision);
  // The traced exits take longer to clear than the schematic turnoffs,
  // so tightly spaced recorded arrivals can need a go-around.
  assert(s.moved >= 73);
  assert(
    Object.values(s.planes).every((p) => p.arrival || p.phase === 'departed'),
  );
  assert.equal(s.planes['FFT 4157'].phase, 'parked');
  assert.equal(s.planes['UAL 1243'].phase, 'parked');
});
