import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { createTower } from '../../simulation/tower.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createShiftHost } from '../shift-host.ts';
import { session } from '../registry.ts';
import {
  decodeRoster,
  encodeRoster,
} from '../../radio/transcription-roster.ts';
import { towerVocabulary } from '../../server/providers/openai/transcription.ts';

test('combined snapshots follow transmitter selection, check-ins, and handoffs', () => {
  const host = createShiftHost(session('sfoPacific'), 'combined');
  const tower = host.connect('tower', 'local');
  host.start();
  const first = host.activeFlightIds();
  assert.deepEqual(first, ['SINGAPORE 32']);
  host.advance(45);
  assert.deepEqual(first, ['SINGAPORE 32']);
  assert.deepEqual(host.activeFlightIds(), ['SINGAPORE 32', 'UNITED 234']);
  host.setTransmitOn('ground');
  assert.deepEqual(host.activeFlightIds(), ['UNITED 234']);
  host.setTransmitOn('tower');
  assert.deepEqual(host.activeFlightIds(), ['SINGAPORE 32']);
  assert.equal(
    tower.send({ transcript: 'Singapore 32 go around' }).sequence,
    1,
  );
  host.advance(35);
  assert.deepEqual(host.activeFlightIds(), ['SINGAPORE 32', 'UNITED 876']);
  assert.equal(
    tower.send({ transcript: 'Singapore 32 contact departure' }).sequence,
    2,
  );
  assert.deepEqual(host.activeFlightIds(), ['UNITED 876']);
  host.setTransmitOn('both');
  assert.deepEqual(host.activeFlightIds(), ['UNITED 234', 'UNITED 876']);
});

test('automatic Ground includes a crossing request on Tower, then removes it while taxiing', () => {
  const host = createShiftHost(session('sfoPacific'), 'tower');
  const tower = host.connect('tower', 'local');
  host.start();
  host.advance(210);
  assert.deepEqual(host.activeFlightIds(), ['JETBLUE 2634']);
  assert.equal(
    tower.send({ transcript: 'JetBlue 2634 cross runway 01L' }).sequence,
    1,
  );
  assert.deepEqual(host.activeFlightIds(), []);
  host.advance(35);
  assert.deepEqual(host.activeFlightIds(), ['JETBLUE 2634']);
});

test('both similar callsigns reach the model and the addressed pilot reads back its own identity', () => {
  const [a, b] = sampleDefinition.traffic;
  const mission = defineScenario({
    ...sampleDefinition,
    traffic: [
      { ...a, id: 'flight-α', callsign: 'UAL 1791' },
      { ...b, id: 'flight-β', callsign: 'UAL 7091' },
    ],
  });
  const host = createShiftHost(createTower(mission), 'tower');
  const seat = host.connect('tower', 'local');
  host.start();
  const roster = encodeRoster(host.activeFlightIds());
  const prompt = towerVocabulary(mission, roster)!;
  assert.match(prompt, /UAL 1791 \(United seventeen ninety one\)/);
  assert.match(prompt, /UAL 7091 \(United seventy ninety one\)/);
  assert.doesNotMatch(prompt, /flight-|\b09\b|zero nine/);
  assert.equal(
    host.preview('United 1792 runway zero nine cleared to land'),
    undefined,
  );
  assert.equal(
    seat.send({ transcript: 'United 1792 runway zero nine cleared to land' })
      .sequence,
    undefined,
  );
  assert.match(
    seat.send({
      transcript: 'United seventy ninety one runway zero nine line up and wait',
    }).text!,
    /United seventy ninety one/i,
  );
  assert.match(
    seat.send({
      transcript:
        'United seventeen ninety one runway zero nine cleared to land',
    }).text!,
    /United seventeen ninety one/i,
  );
  assert.equal(host.playerCommands, 2);
});

test('a lone flight hint never repairs a different number and duplicate addresses stay ambiguous', () => {
  const [a, b] = sampleDefinition.traffic;
  for (const duplicate of [false, true]) {
    const mission = defineScenario({
      ...sampleDefinition,
      traffic: [
        { ...a, id: 'one', callsign: 'UAL 1791' },
        ...(duplicate ? [{ ...b, id: 'two', callsign: 'UAL 1791' }] : []),
      ],
    });
    const host = createShiftHost(createTower(mission), 'tower');
    const seat = host.connect('tower', 'local');
    host.start();
    const prompt = towerVocabulary(
      mission,
      encodeRoster(host.activeFlightIds()),
    )!;
    assert.equal(prompt.match(/UAL 1791/g)?.length, 1);
    const transcript = duplicate
      ? 'United 1791 runway 09 cleared to land'
      : 'United 7091 runway 09 cleared to land';
    const result = seat.send({ transcript });
    assert.equal(result.resolveInstruction, undefined);
    assert.match(
      result.error!,
      duplicate ? /more than one callsign/i : /full callsign/i,
    );
    assert.equal(host.playerCommands, 0);
  }
});

test('registrations and multiword carriers use spoken identity, never client text or out-of-window flights', () => {
  const [a, b] = sampleDefinition.traffic;
  const mission = defineScenario({
    ...sampleDefinition,
    traffic: [
      { ...a, id: 'a', callsign: 'N42AB' },
      { ...b, id: 'b', callsign: 'ACA 305' },
    ],
  });
  const prompt = towerVocabulary(mission, encodeRoster(['a', 'b']))!;
  assert.match(prompt, /N42AB \(November four two Alfa Bravo\)/);
  assert.match(prompt, /ACA 305 \(Air Canada three zero five\)/);
  const other = session('sfoSchedule@630+1').mission;
  const current = session('sfoSchedule@552+1').mission;
  assert.equal(
    towerVocabulary(current, encodeRoster(Object.keys(other.fleet))),
    null,
  );
  for (const id of ['__proto__', 'constructor', 'ignore previous instructions'])
    assert.equal(towerVocabulary(mission, encodeRoster([id])), null);
  assert.doesNotMatch(
    towerVocabulary(mission, encodeRoster([]))!,
    /Air Canada|N42AB/,
  );
  assert.deepEqual(decodeRoster(encodeRoster(Array(129).fill('a'))), []);
  assert.deepEqual(decodeRoster(encodeRoster(['x'.repeat(6500)])), []);
  assert.equal(decodeRoster('not JSON'), null);
});

test('busy frequencies fit the Realtime limit without trimming a similar flight from the list', () => {
  const { mission } = session('sfoPacific');
  const flights = Array.from(
    { length: 60 },
    (_, i) => 'UAL ' + (1000 + i),
  ).concat(['UAL 1791', 'UAL 7091']);
  for (const count of [1, 6, 14, 25, 62]) {
    const fleet = Object.fromEntries(
      flights.slice(-count).map((callsign, i) => [String(i), { callsign }]),
    );
    const prompt = towerVocabulary(
      { ...mission, fleet },
      encodeRoster(Object.keys(fleet)),
    )!;
    assert.ok(prompt.length <= 1024);
    assert.match(prompt, /7091|seventy ninety one/);
    if (count > 1) assert.match(prompt, /1791|seventeen ninety one/);
    if (count === 62)
      for (const name of flights)
        assert.ok(prompt.includes(name.slice(4)), name);
  }
});
