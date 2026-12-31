import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { radioManifests } from '../../content/radio-manifest.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { authorizeCue } from '../../server/radio-cue.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { replayShift } from '../../simulation/replay/recording.ts';
import { createTower } from '../../simulation/tower.ts';
import { session } from '../registry.ts';
import { createShiftHost } from '../shift-host.ts';

const sfo = session('sfoSchedule@810+30');
const multiRoute = session('sfoSchedule@630+1');
const evening = session('sfoSchedule@1200+1');
const eveningDeparture = 'SFO-46158231';
const id = 'SFO-46156409';
const taxi = 'taxi to runway 01R via A A1';
const spokenTaxi = 'taxi to runway zero one right via Alpha, Alpha one';
const spoken =
  'Delta nine seventy-seven, San Francisco Ground, i would like you to ' +
  spokenTaxi;

function start(
  mode: 'ground' | 'combined' = 'combined',
  tower = sfo,
  time = 119,
) {
  const host = createShiftHost(tower, mode);
  const ground = host.connect('ground', 'local');
  host.start();
  host.advance(time);
  return { host, ground };
}

type Shift = ReturnType<typeof start>;

function offer(ground: Shift['ground'], transcript: string) {
  const result = ground.send({ transcript });
  assert(result.dialogue && result.resolveInstruction, transcript);
  return result.resolveInstruction;
}

function refusal(
  { host, ground }: Shift,
  transcript: string,
  proposal: string,
  requireOffer = false,
) {
  const before = host.snapshot();
  const result = ground.send({ transcript });
  if (requireOffer)
    assert(result.dialogue && result.resolveInstruction, transcript);
  const outcome = result.resolveInstruction?.(proposal) ?? result;
  assert(outcome.error, transcript + ' → ' + proposal);
  const after = host.snapshot();
  assert.deepEqual(after.state.planes, before.state.planes, transcript);
  assert.deepEqual(
    after.state.recording.commands,
    before.state.recording.commands,
    transcript,
  );
  assert.deepEqual(after.history, before.history, transcript);
  assert.equal(
    after.state.events.filter((event) => event.kind === 'clearance').length,
    before.state.events.filter((event) => event.kind === 'clearance').length,
    transcript,
  );
  return result;
}

for (const mode of ['ground', 'combined'] as const) {
  test(`Ground taxi interpretation in ${mode} records and reads back once and survives replay`, () => {
    const { host, ground } = start(mode);
    assert.equal(host.view.planes[id].groundRequest, 'taxi');
    assert.equal(host.voiceSeat(spoken), 'ground');
    const before = host.snapshot();
    assert.equal(host.preview(spoken), undefined);
    assert.deepEqual(host.snapshot(), before);
    const txCount = host.view.events.filter(
      (event) => event.kind === 'tx',
    ).length;
    const resolve = offer(ground, spoken);
    assert.equal(host.playerCommands, 0);
    assert.deepEqual(host.view.planes, before.state.planes);
    host.advance(1);
    const tick = host.tick;
    const outcome = resolve(taxi);
    assert.equal(outcome.error, undefined);
    assert.equal(outcome.sequence, 1);
    assert.equal(host.view.planes[id].taxiRoute, 'A A1');
    assert.equal(host.view.planes[id].groundRequest, undefined);
    const accepted = host.snapshot();
    assert(resolve(taxi).error);
    assert.deepEqual(host.snapshot(), accepted);
    assert.equal(
      host.view.events.filter((event) => event.kind === 'tx').length,
      txCount + 1,
    );
    const readbacks = host.view.events.filter(
      (event) => event.kind === 'clearance' && event.id === id,
    );
    assert.equal(readbacks.length, 1);
    assert.equal(readbacks[0].radio, 'groundTaxi');
    assert.equal(readbacks[0].frequency, 'ground');
    assert.equal(readbacks[0].rwy, '01R');
    assert.equal(readbacks[0].destination, 'A A1');
    assert.equal(readbacks[0].t, host.view.t);
    assert.deepEqual(accepted.history, [
      {
        actor: 'local',
        seat: 'ground',
        commandId: 1,
        sequence: 1,
        source: 'voice',
        tick,
        operation: id,
      },
    ]);
    const commands = host.view.recording.commands;
    assert.equal(commands.length, 1);
    assert.equal(commands[0].tick, tick);
    assert.equal(commands[0].id, id);
    assert.deepEqual(commands[0].intent, {
      action: 'taxi',
      destination: 'A A1',
      runway: undefined,
    });
    host.advance(5);
    assert.deepEqual(
      replayShift(sfo, host.view.recording).planes,
      host.view.planes,
    );
  });
}

test('Ground rejects a model that changes the action, adds restrictions or changes explicit taxi details', () => {
  for (const proposal of [
    'taxi',
    'taxi to runway 01R',
    'taxi to runway 01L via A A1',
    'taxi to runway 01 via A A1',
    'taxi to runway 01R via A',
    'taxi to runway 01R via Y A A1',
    'taxi to runway 01R via A1 A',
    'taxi to runway 01R via A A1 A',
    'taxi via A A1',
    'taxi to runway 01R via A A1 hold short runway 01L',
    'taxi to runway 01R via A A1 then contact tower',
    'Delta 977 ' + taxi,
    'contact tower',
  ])
    refusal(start(), spoken, proposal, true);

  refusal(
    start(),
    'Delta 977, i would like you to taxi via Alpha Alpha one',
    taxi,
    true,
  );
  refusal(
    start(),
    'Delta 977, i would like you to taxi to runway zero one right',
    taxi,
  );
});

test('Ground cannot repair an unsafe or ambiguous original transmission', () => {
  for (const transcript of [
    'Delta 977, i would like you to taxi to runway 01L via Alpha Alpha one',
    'Delta 977, i would like you to taxi to runway 01 via Alpha Alpha one',
    'Delta 977, i would like you to taxi to runway 01R via Bravo Bravo one',
    'Delta 977, i would like you to taxi to runway 01R via Alpha or Alpha one',
    'Delta 977, please ' + spokenTaxi + '?',
    'Delta 977, can you ' + spokenTaxi,
    'Delta 977, please ' + spokenTaxi + ' after the landing traffic',
    'Delta 977, if able, please ' + spokenTaxi,
    'Delta 977, do not ' + spokenTaxi,
    'Delta 977, please ' + spokenTaxi + ' but stop short of runway 01L',
    'Delta 977, please ' + spokenTaxi + ', then cross runway 01L',
    'Delta 977, please ' + spokenTaxi + ', then',
    'Delta 977, please ' + spokenTaxi + ', correction hold position',
    'Delta 977, please ' + spokenTaxi + ', Alaska 570',
    'Delta 977, please ' + spokenTaxi + ', Delta 977',
    'Delta 978, please ' + spokenTaxi,
    'Delta 977, Oakland Ground, please ' + spokenTaxi,
    'Delta 977, San Francisco Tower, please ' + spokenTaxi,
  ])
    refusal(start(), transcript, taxi);
});

test('Ground sends United 2409 from F11 along either cleared route to 01L', () => {
  const geometry = createAirportGeometry(evening.mission.airport);
  const lane = geometry.lane('01L');
  const paths = [
    [
      'A M',
      'United twenty-four zero nine San Francisco Ground, runway zero one left, taxi via Alpha Mike.',
    ],
    [
      'B',
      'United twenty four zero nine, San Francisco Ground, runway zero one left, taxi via Bravo.',
    ],
  ] as const;
  const flown = paths.map(([route, transcript]) => {
    const { host, ground } = start('combined', evening, 71);
    const p = host.view.planes[eveningDeparture];
    assert.equal(p.departureGate?.gate, 'F11');
    assert.equal(p.groundRequest, 'taxi');
    assert.ok(
      host
        .actionOptions(p)
        .some((option) => 'action' in option && option.destination === route),
    );
    const path = host.previewTaxi(p.id, route);
    assert.ok(path);
    assert.deepEqual(path.crossings, []);
    const before = host.snapshot();
    assert.equal(host.voiceSeat(transcript), 'ground');
    assert.equal(host.preview(transcript)?.destination, route);
    assert.deepEqual(host.snapshot(), before);
    assert.equal(ground.send({ transcript }).sequence, 1);
    assert.equal(p.taxiRoute, route);
    assert.equal(p.groundRequest, undefined);
    assert.deepEqual(
      p.motion.route,
      path.taxi.slice(1).map((point) => geometry.worldToLocal(lane, point)),
    );
    const readbacks = host.view.events.filter(
      (event) => event.kind === 'clearance' && event.id === p.id,
    );
    assert.equal(readbacks.length, 1);
    assert.equal(readbacks[0].destination, route);
    assert.equal(readbacks[0].rwy, '01L');
    host.advance(5);
    assert.deepEqual(
      replayShift(evening, host.view.recording).planes,
      host.view.planes,
    );
    return path.taxi;
  });
  assert.notDeepEqual(flown[0], flown[1]);
});

test('Ground keeps both halves of a conversational taxi route to 01R', () => {
  const tower = session('sfoSchedule@823+1');
  const shift = start('ground', tower, 45);
  const { host, ground } = shift;
  const p = host.view.planes['SFO-46156390'];
  const line =
    'Southwest 3504, runway one right, taxi via Alpha, and let’s go Whiskey Bravo Hotel Alpha Alpha one';
  const destination = 'A W B H A A1';
  const proposal = 'taxi to runway 01R via ' + destination;
  for (const unsafe of [
    line.replace('3504', '3505'),
    line.replace('right', 'left'),
    line.replace('Whiskey Bravo', 'Bravo Whiskey'),
    line.replace('and let’s go', 'behind the CRJ let’s go'),
    line.replace('Alpha one', 'Alpha let’s go one'),
    line + ' then hold short of Bravo',
    line + ' and monitor Tower',
  ])
    refusal(shift, unsafe, proposal);
  const request = line
    .replace('runway', 'I would like you to taxi to runway')
    .replace('taxi via', 'via');
  refusal(shift, request, 'taxi to runway 01R via A G B H A A1', true);
  const preview = host.preview(line);
  assert.equal(preview?.destination, destination);
  assert.equal(
    host.preview(
      line.replace('one right', '1 right').replace('and let’s', 'lets'),
    )?.destination,
    destination,
  );
  assert.equal(ground.send({ transcript: line }).sequence, 1);
  assert.equal(p.taxiRoute, destination);
  assert.deepEqual(host.view.events.at(-1), preview);
  assert.match(
    preview.text,
    /^Via Alfa Whiskey Bravo Hotel Alfa Alfa one for runway one right, Southwest/,
  );
  const lineForPilot = authorizeCue(readbackCue(tower.mission.id, preview));
  assert.ok(lineForPilot);
  const verify = compileReadbackValidation(
    lineForPilot.text,
    lineForPilot.readbackContext,
  );
  assert.ok(verify(preview.text));
  assert.ok(!verify(preview.text.replace('Whiskey Bravo', 'Bravo Whiskey')));
  assert.ok(!verify(preview.text.replace('one right', 'one left')));
  host.advance(5);
  assert.deepEqual(
    replayShift(tower, host.view.recording).planes,
    host.view.planes,
  );
});

test('Ground can infer the final queue lead but a model cannot add or remove it', () => {
  const shift = start('combined', evening, 71);
  const transcript =
    'United 2409, San Francisco Ground, i would like you to taxi to runway zero one left via ';
  refusal(shift, transcript + 'Alpha', 'taxi runway 01L via A M', true);
  refusal(shift, transcript + 'Alpha Mike', 'taxi runway 01L via A', true);
  refusal(shift, transcript + 'Alpha', 'taxi runway 01L via B', true);
  refusal(shift, transcript + 'Alpha', 'taxi runway 01R via A', true);
  refusal(shift, transcript + 'Alpha Bravo', 'taxi runway 01L via A G B');
  assert.equal(
    offer(shift.ground, transcript + 'Alpha')('taxi runway 01L via A').sequence,
    1,
  );
  const readback = shift.host.view.events.find(
    (event) => event.kind === 'clearance' && event.id === eveningDeparture,
  );
  assert.equal(readback?.destination, 'A M');
  assert.match(readback.text, /via Alfa Mike/i);
});

test('Ground preserves the choice between two available routes', () => {
  const shift = start('combined', multiRoute, 32);
  const departure = 'SFO-46155078';
  const { host, ground } = shift;
  assert.ok(host.previewTaxi(departure, 'A F C'));
  assert.ok(host.previewTaxi(departure, 'A L F C'));
  const transcript =
    'United five seventy-three, i would like you to taxi runway two eight right via Alpha Lima Foxtrot Charlie';
  refusal(shift, transcript, 'taxi runway 28R via A F C', true);
  refusal(shift, transcript, 'taxi runway 28R', true);
  refusal(
    shift,
    'United 573, i would like you to taxi runway 28R',
    'taxi runway 28R via A F C',
  );
  const ambiguous = refusal(
    shift,
    'United 573, i would like you to taxi runway 28R via Alpha Foxtrot Charlie or Alpha Lima Foxtrot Charlie',
    'taxi runway 28R via A L F C',
  );
  assert.equal(ambiguous.dialogue, undefined);
  assert.equal(ambiguous.resolveInstruction, undefined);
  assert.equal(
    offer(ground, transcript)('taxi runway 28R via A L F C').sequence,
    1,
  );
  assert.equal(host.view.planes[departure].taxiRoute, 'A L F C');
});

test('Ground corroborates a conversational taxi route and runway', () => {
  const { ground, host } = start('combined', multiRoute, 32);
  const transcript =
    'United 573, please take Alpha Foxtrot Charlie to runway two eight right';
  const missingCrossing =
    'United 573, please take Alpha Foxtrot to runway two eight right';
  assert.equal(
    refusal({ host, ground }, missingCrossing, 'taxi runway 28R via A F C')
      .resolveInstruction,
    undefined,
  );
  refusal({ host, ground }, transcript, 'taxi to runway 28R via AFC', true);
  const resolve = offer(ground, transcript);
  assert.equal(resolve('taxi runway 28R via A F C').sequence, 1);
  assert.equal(host.view.planes['SFO-46155078'].taxiRoute, 'A F C');
});

function lakeArrival() {
  const mission = defineScenario({
    ...sampleDefinition,
    id: 'lake-arrival',
    traffic: [
      {
        ...sampleDefinition.traffic[0],
        arrivalStand: 's1',
        arrivalGate: { gate: 'E11', match: 'flight-number' },
      },
    ],
    airport: {
      ...sampleDefinition.airport,
      directions: {
        '09': {
          pavement: '09',
          routes: {
            entry: {
              queue: [[2910, 90]],
              feed: [[2910, 60]],
              line: [[2872, 0]],
            },
            exits: {
              A: {
                exit: [
                  [1350, 0],
                  [1345, 20],
                  [1345, 200],
                ],
                ground: [[1200, 200]],
              },
            },
          },
        },
      },
      ground: {
        arrivals: { '09': { A: ['lead'] } },
        stands: { s1: { parking: 'park', pushback: 'push', departures: {} } },
        segments: {
          lead: [
            [1800, -120],
            [1900, -150],
          ],
          east: [
            [1900, -150],
            [2030, -152],
            [2100, -180],
          ],
          west: [
            [1900, -150],
            [1940, -205],
            [2100, -180],
          ],
          merge: [
            [2100, -180],
            [2150, -200],
          ],
          park: [
            [2150, -200],
            [2200, -280],
          ],
          push: [
            [2200, -280],
            [2150, -200],
          ],
        },
        turns: {
          lead: ['east', 'west'],
          east: ['merge'],
          west: ['merge'],
          merge: ['park'],
        },
        taxiways: {
          lead: ['N'],
          east: ['E4'],
          west: ['W', 'R'],
          merge: ['Q'],
          park: [],
        },
      },
    },
  });
  const shift = start('combined', createTower(mission), 0);
  const { host } = shift;
  const [p] = Object.values(host.view.planes);
  const tower = host.connect('tower', 'local-tower');
  assert.ok(tower.send({ id: p.id, intent: { action: 'land' } }).sequence);
  while (p.phase !== 'vacated' && !host.view.finished) host.advance(0.5);
  assert.ok(
    tower.send({ id: p.id, intent: { action: 'handoffGround' } }).sequence,
  );
  assert.equal(p.groundRequest, 'taxi');
  return { ...shift, p, mission };
}

test('Lake Ground requires a unique arrival route and preserves spoken gate and taxiways in AI interpretation', () => {
  const shift = lakeArrival();
  const { host, ground, p, mission } = shift;
  const call = 'United twelve forty-three, Lake Ground, ';
  const east = 'taxi to gate E11 via N E4 Q';
  const west = 'taxi to gate E11 via N W R Q';
  for (const instruction of [
    'i would like you to taxi to gate Echo one two via November Echo four Quebec',
    'i would like you to taxi to gate Echo one one via November Quebec',
    'i would like you to taxi to gate Echo one one via Echo four November Quebec',
    'i would like you to taxi to gate Echo one one via November Echo four Quebec then cross runway 09',
  ]) {
    const result = refusal(shift, call + instruction, east);
    assert.equal(result.resolveInstruction, undefined);
  }
  const shortened =
    call +
    'i would like you to taxi via November Whiskey Quebec to the gate Echo one one';
  for (const proposal of [
    west,
    'taxi to gate E11 via N R Q',
    'taxi to parking via N W Q',
  ])
    refusal(shift, shortened, proposal, true);
  refusal(shift, call + 'i would like you to ' + west, east, true);
  assert.equal(
    offer(ground, shortened)('taxi to gate E11 via N W Q').error,
    undefined,
  );
  assert.equal(p.taxiRoute, 'N W R Q');
  const readbacks = host.view.events.filter(
    (event) => event.kind === 'clearance' && event.radio === 'groundTaxi',
  );
  assert.equal(readbacks.length, 1);
  const [readback] = readbacks;
  assert.equal(readback.destination, 'N W R Q');
  assert.match(
    readback.text,
    /^Taxi to parking via November Whiskey Romeo Quebec/,
  );
  const registry = radioRegistry(
    radioManifests(new Map([[mission.id, mission]])),
  );
  const cue = readbackCue(mission.id, readback);
  const pilot = authorizeCue(cue, registry);
  assert.ok(pilot);
  const valid = compileReadbackValidation(pilot.text, pilot.readbackContext);
  assert.ok(valid('Taxi to parking via N W R Q, United 1243.'));
  assert.equal(valid('Taxi to parking via N W Q, United 1243.'), false);
  assert.equal(valid('Taxi to parking via N E4 Q, United 1243.'), false);
  assert.equal(authorizeCue({ ...cue, destination: 'N W Q' }, registry), null);
  const controller = controllerIntentTransmission(
    p,
    { action: 'taxi', destination: 'N W R Q' },
    mission,
  );
  assert.ok(controller);
  assert.equal(authorizeCue(controller.cue, registry)?.text, controller.text);
  host.advance(5);
  assert.deepEqual(
    replayShift(createTower(mission), host.view.recording).planes,
    host.view.planes,
  );
});

test('Lake Ground accepts a plain taxi to parking with more than one named path', () => {
  const { p, host, ground } = lakeArrival();
  const transcript = 'United 1243, Lake Ground, taxi to parking';
  assert.equal(host.preview(transcript)?.destination, undefined);
  assert.equal(ground.send({ transcript }).error, undefined);
  assert.equal(p.groundRequest, undefined);
  assert.equal(p.taxiRoute, 'N E4 Q');
});

test('Ground keeps the spoken 28L entry and route through interpretation', () => {
  const tower = session('sfoSchedule@645+1');
  const departure = 'SFO-46155189';
  const shift = start('ground', tower, 80);
  const transcript =
    'United 2380, i would like you to taxi runway 28L via Alpha Lima Foxtrot Foxtrot two';
  refusal(shift, transcript, 'taxi runway 28L via A L F', true);
  refusal(shift, transcript, 'taxi runway 28L via A L F C', true);
  refusal(shift, transcript, 'taxi runway 28L via A F F2', true);
  refusal(shift, transcript, 'taxi runway 28R via A L F F2', true);
  refusal(shift, transcript, 'taxi runway 28L at F2 via A L F', true);
  assert.equal(
    offer(shift.ground, transcript)('taxi runway 28L via A L F F2').sequence,
    1,
  );
  assert.equal(shift.host.view.planes[departure].taxiRoute, 'A L F F2');

  const explicit = start('ground', tower, 80);
  const atEntry =
    'United 2380, i would like you to taxi runway two eight left at Foxtrot two via Alpha Lima Foxtrot';
  refusal(explicit, atEntry, 'taxi runway 28L via A L F F2', true);
  refusal(explicit, atEntry, 'taxi runway 28L at C via A L F', true);
  refusal(explicit, atEntry, 'taxi runway 28L at F2 via A L F F2', true);
  assert.equal(
    offer(explicit.ground, atEntry)('taxi runway 28L at F2 via A L F').sequence,
    1,
  );
  assert.equal(explicit.host.view.planes[departure].taxiRoute, 'A L F F2');

  const implicit = start('ground', tower, 80);
  const via = 'United 2380, taxi runway 28L via Alpha Lima Foxtrot';
  assert.match(
    implicit.host.preview(via)?.text ?? '',
    /via Alfa Lima Foxtrot Charlie/,
  );
  assert.equal(implicit.ground.send({ transcript: via }).sequence, 1);
  assert.equal(implicit.host.view.planes[departure].taxiRoute, 'A L F C');
});

test('a rejected Ground proposal consumes its pending interpretation', () => {
  const { host, ground } = start();
  const resolve = offer(ground, spoken);
  assert(resolve('taxi').error);
  const rejected = host.snapshot();
  assert(resolve(taxi).error);
  assert.deepEqual(host.snapshot(), rejected);
  assert.equal(host.playerCommands, 0);
});

test('a delayed Ground interpretation is void after a newer command or seat reassignment', () => {
  for (const change of [
    ({ ground }: Shift) => ground.send({ transcript: 'disregard' }),
    ({ ground }: Shift) => {
      assert.equal(
        ground.send({ id, intent: { action: 'taxi', destination: 'A A1' } })
          .sequence,
        1,
      );
    },
    ({ ground }: Shift) => ground.offer('relief').accept('relief'),
    ({ host }: Shift) => host.advance(13),
    ({ host }: Shift) => {
      host.pause(true);
      host.pause(false);
    },
    ({ host }: Shift) => host.setTransmitOn('tower'),
  ]) {
    const shift = start();
    const resolve = offer(shift.ground, spoken);
    change(shift);
    const before = shift.host.snapshot();
    assert(resolve(taxi).error);
    assert.deepEqual(shift.host.snapshot(), before);
  }
});

test('Tower cannot apply the corroborated Ground taxi clearance', () => {
  const { host } = start();
  const tower = host.connect('tower', 'local-tower');
  const before = host.snapshot();
  const result = tower.send({ transcript: spoken });
  assert((result.resolveInstruction?.(taxi) ?? result).error);
  assert.equal(host.playerCommands, 0);
  assert.deepEqual(host.view.planes, before.state.planes);
  assert.deepEqual(
    host.view.recording.commands,
    before.state.recording.commands,
  );
});

test('a Tower command leaves a pending Ground interpretation available in Combined', () => {
  const { ground, host } = start();
  const tower = host.connect('tower', 'local-tower');
  const resolve = offer(ground, spoken);
  assert.equal(
    tower.send({ id: 'SFO-46156811', intent: { action: 'continue' } }).sequence,
    1,
  );
  assert.equal(resolve(taxi).sequence, 2);
  assert.equal(host.view.planes[id].taxiRoute, 'A A1');
  assert.deepEqual(
    host.snapshot().history.map(({ seat, actor }) => [seat, actor]),
    [
      ['tower', 'local-tower'],
      ['ground', 'local'],
    ],
  );
});

test('Ground fallback preserves the local Tower station and explicit frequency', () => {
  const lake = createTower(defineScenario(sampleDefinition));
  const shift = start('combined', lake, 0);
  const { host, ground } = shift;
  const transcript =
    'United seventy-seven, Lake Ground, i would like you to contact tower';
  refusal(shift, transcript.replace('Lake', 'San Francisco'), 'contact tower');
  const monitor = transcript.replace('contact', 'monitor');
  refusal(shift, monitor, 'contact tower', true);
  refusal(shift, transcript, 'monitor tower', true);
  refusal(shift, monitor + ' on 120.300', 'monitor tower', true);
  refusal(shift, transcript, 'contact tower 120.300', true);
  refusal(shift, transcript + ' on 120.300', 'contact tower', true);
  refusal(shift, transcript + ' on 120.300', 'contact tower 120.350', true);
  refusal(shift, transcript + ' on 120.350', 'contact tower 120.300');
  assert.equal(
    offer(ground, transcript + ' on 120.300')('contact tower 120.300').sequence,
    1,
  );
  assert.equal(host.view.planes['UAL 77'].controller, 'tower');
  refusal(shift, transcript, 'contact tower');
});

test('Ground cannot select one of two live aircraft with the same callsign', () => {
  const lake = createTower(
    defineScenario({
      ...sampleDefinition,
      traffic: sampleDefinition.traffic.map((flight) => ({
        ...flight,
        callsign: 'UAL 77',
      })),
    }),
  );
  const shift = start('combined', lake, 0);
  assert.equal(Object.keys(shift.host.view.planes).length, 2);
  refusal(
    shift,
    'United seventy-seven, Lake Ground, i would like you to contact tower',
    'contact tower',
  );
});

test('Ground hold and resume interpretations use the aircraft surface context', () => {
  const shift = start();
  const { host, ground } = shift;
  const hold = 'Delta 977, i would like you to hold position';
  const resume = 'Delta 977, i would like you to resume taxi';
  refusal(shift, hold, 'hold position');
  assert.equal(ground.send({ transcript: 'Delta 977 ' + taxi }).sequence, 1);
  assert.equal(offer(ground, hold)('hold position').sequence, 2);
  assert.equal(host.view.planes[id].taxiHeld, true);
  assert.equal(offer(ground, resume)('resume taxi').sequence, 3);
  assert.ok(!host.view.planes[id].taxiHeld);
});

test('monitor Tower waits for the Ground readback, then listens silently until addressed', () => {
  const host = createShiftHost(sfo, 'combined', () => true);
  const ground = host.connect('ground', 'local');
  const tower = host.connect('tower', 'tower');
  host.start();
  host.advance(119);
  const p = host.view.planes[id];
  const transcript = 'Delta nine seventy-seven monitor tower';
  assert.ok(ground.send({ transcript }).error);
  assert.equal(ground.send({ transcript: 'Delta 977 ' + taxi }).sequence, 1);
  host.finishReadback(host.view.events.at(-1)!);
  while (host.view.t < 360 && p.groundRequest !== 'tower') host.advance(1);
  assert.equal(p.groundRequest, 'tower');
  assert.equal(host.voiceSeat(transcript), 'ground');
  const start = host.view.events.length;
  assert.equal(ground.send({ transcript }).sequence, 2);
  const event = host.view.events.at(-1)!;
  assert.equal(event.radio, 'groundMonitorTower');
  assert.equal(event.frequency, 'ground');
  assert.match(event.text, /Monitoring Tower, Delta/i);
  assert.equal(
    authorizeCue(readbackCue(host.view.mode, event))?.text,
    event.text.replace(',', ''),
  );
  host.advance(3);
  assert.equal(p.controller, 'ground');
  host.finishReadback(event);
  host.advance(115);
  assert.equal(p.controller, 'tower');
  assert.equal(p.phase, 'holding');
  assert.deepEqual(
    host.view.events
      .slice(start)
      .filter((e) => e.id === id && e.radio)
      .map((e) => e.radio),
    ['groundMonitorTower'],
  );
  assert.equal(
    tower.send({
      transcript:
        'Delta nine seventy seven runway zero one right line up and wait',
    }).sequence,
    3,
  );
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(1);
  assert.equal(p.phase, 'turning');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});

test('Ground extracts a complete conversational taxi instruction and keeps the original log', () => {
  const { host, ground } = start();
  const transcript =
    "Delta 977, San Francisco Ground, that's correct, please go ahead and taxi via Alpha Alpha one.";
  assert.equal(host.preview(transcript)?.destination, 'A A1');
  const result = ground.send({ transcript });
  assert.equal(result.sequence, 1);
  assert.equal(result.dialogue, undefined);
  assert.ok(host.view.events.some((e) => e.text === 'YOU · ' + transcript));
  assert.equal(host.view.planes[id].taxiRoute, 'A A1');
  const arrival = lakeArrival();
  const ramp =
    'United 1243, appreciate it, taxi to the ramp via November Echo four Quebec.';
  assert.equal(arrival.ground.send({ transcript: ramp }).sequence, 3);
  assert.equal(arrival.p.taxiRoute, 'N E4 Q');
});

test('taxi evidence preserves the target, ordered route, and repeated taxiway letters in conversational speech', () => {
  const shift = start();
  const { host, ground } = shift;
  const raw =
    'Delta 977, for runway zero one right, taxi using Alpha, Alpha one for me.';
  for (const proposal of [
    'taxi via A A1',
    'taxi runway 01L via A A1',
    'taxi runway 01R via A1',
    'taxi runway 01R via A1 A',
    'taxi runway 01R via A A1 then cross runway 01L',
  ]) {
    refusal(shift, raw, proposal, true);
  }
  for (const suffix of [
    ' if able',
    ' after traffic',
    ' hold short of Bravo',
    ' or via Bravo',
    ' except Alpha one',
    ' and monitor tower',
  ]) {
    refusal(shift, raw.slice(0, -1) + suffix, taxi);
  }
  assert.equal(offer(ground, raw)(taxi).sequence, 1);
  assert.equal(host.view.planes[id].taxiRoute, 'A A1');
  assert.deepEqual(
    replayShift(sfo, host.view.recording).planes,
    host.view.planes,
  );
});
