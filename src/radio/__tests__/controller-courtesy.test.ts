import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario, register } from '../../scenarios/scenario.ts';
import { createSessions, session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';

const lake = defineScenario({
  ...sampleDefinition,
  airport: {
    ...sampleDefinition.airport,
    groundFrequency: '121.8',
    departureFrequency: '126.350',
  },
});
const lakeTower = createSessions(register([lake]))(lake.id);

test('the spoken American 1022 handoff at 5:44 previews and executes once', () => {
  const tower = session('sfoSchedule@810+30');
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  const { id } = host.view.schedule.find(
    (flight) => flight.flight === 'AAL1022',
  );
  host.start();
  while (host.view.t < 250 && host.view.planes[id]?.phase !== 'holding')
    host.advance(1);
  assert(
    seat.send({
      transcript:
        'American ten twenty-two, runway zero one left, cleared for takeoff.',
    }).text,
  );
  host.advance(344 - host.view.t);
  assert.equal(host.tick, 344 * 20);
  assert.equal(host.view.planes[id].phase, 'airborne');
  const requests = () =>
    host.view.events.filter(
      (event) => event.id === id && event.radio === 'requestDeparture',
    );
  assert.equal(requests().length, 1);

  const transcript =
    'American ten twenty-two, contact NorCal Departure, good day.';
  const before = structuredClone(host.view);
  const readback = host.preview(transcript);
  assert.equal(readback?.id, id);
  assert.equal(readback?.radio, 'departure');
  assert.deepEqual(host.view, before);
  const result = seat.send({ transcript });
  assert.equal(result.error, undefined);
  assert.equal(result.dialogue, undefined);
  assert.equal(result.text, readback.text);
  assert.equal(host.view.planes[id].controller, 'departure');
  assert.equal(host.playerCommands, 2);
  assert(
    host.view.events.some(
      (event) => event.kind === 'tx' && event.text === 'YOU · ' + transcript,
    ),
  );
  assert.deepEqual(host.view.events.at(-1), readback);
  assert(!host.currentReport(requests()[0]));
  host.advance(50);
  assert.equal(requests().length, 1);
});

test('Lake Tower, surface, correction and identity paths accept only endpoint courtesies', () => {
  const shift = lakeTower.fresh();
  const { planes } = shift;
  const id = 'UAL 1243';
  const land = { id, action: 'land', runway: '09' };

  for (const transcript of [
    'Good morning, Lake Tower, United 1243 runway zero nine cleared to land.',
    'Lake Tower, good afternoon, United 1243 runway 09 cleared to land, good night!',
    'United 1243, good evening, runway 09 cleared to land thanks',
    'United 1243, Lake Tower, good morning, runway 09 cleared to land.',
    'Good day Lake Tower United 1243 runway 09 cleared to land.',
    'United 1243 good day Lake Tower runway 09 cleared to land.',
    'Runway 09 cleared to land, thank you, United 1243. Have a good one.',
    'Runway 09 cleared to land United 1243 see ya',
    'United 1243 continue approach, correction, runway zero nine cleared to land, goodbye.',
    'United 1243 go around, correction, good morning, runway zero nine cleared to land.',
    'United 77 continue approach, make that, runway 09 cleared to land United 1243, take care.',
  ]) {
    assert.deepEqual(lakeTower.parse(transcript, planes), land, transcript);
  }
  assert.equal(
    lakeTower.addressedPilot(
      'Can you hear us, United 1243? Thank you.',
      planes,
    ),
    id,
  );

  assert.deepEqual(
    lakeTower.parse(
      'United 1243, cross runway zero nine, then contact ground 121.8, thanks.',
      planes,
    ),
    {
      id,
      actions: [{ action: 'cross', runway: '09' }, { action: 'handoffGround' }],
    },
  );
  assert.deepEqual(
    lakeTower.parse(
      'United 1243 hold short runway 09, correction, crossway 09',
      planes,
    ),
    { id, actions: [{ action: 'cross', runway: '09' }] },
  );
  assert.deepEqual(
    lakeTower.parse(
      'Contact Lakeside Departure one two six decimal three five zero, United 77, have a great day.',
      planes,
    ),
    {
      id: 'UAL 77',
      action: 'handoff',
    },
  );

  lakeTower.activate(shift);
  const transcript =
    'Good morning, runway 09 cleared to land, United 1243, thank you.';
  const before = structuredClone(shift);
  const preview = lakeTower.previewReadback(shift, transcript);
  assert.equal(preview?.radio, 'land');
  assert.deepEqual(shift, before);
  assert.equal(lakeTower.transmit(shift, transcript).text, preview.text);

  while (shift.t < 150 && planes[id].phase !== 'vacated')
    lakeTower.step(shift, 0.05);
  assert.equal(planes[id].phase, 'vacated');
  const ground = 'Contact ground 121.8, United 1243. Have a nice night.';
  const groundPreview = lakeTower.previewReadback(shift, ground);
  assert.equal(groundPreview?.radio, 'ground');
  assert.equal(planes[id].controller, 'tower');
  assert.equal(lakeTower.transmit(shift, ground).text, groundPreview.text);
  assert.equal(planes[id].controller, 'ground');
});

test('courtesy handling retains ambiguous wording, frequencies and full callsigns', () => {
  const { planes } = lakeTower.fresh();
  for (const transcript of [
    'United 1244 runway 09 cleared to land, thank you.',
    'United 1243 runway 09 cleared to land, United 77, good day.',
    'United 1243, runway 09, thanks, cleared to land.',
    'United 1243 good day San Francisco Tower runway 09 cleared to land.',
    'United 1243 runway 09 good day Lake Tower cleared to land.',
    'United 1243 good day Lake Tower United 77 runway 09 cleared to land.',
    'United 1243 runway 09 cleared to land? Thank you.',
    'United 1243 runway 09 cleared to land, have a good one?',
    'United 1243 runway 09 cleared to land or go around, good day.',
    'United 1243 do not go around, good day.',
    'United 1243 cross runway 09 but hold short, thank you.',
    'United 1243 cross runway 09, thanks, then contact ground.',
    'United 1243, exit at, good day.',
    'United 1243 cross runway 09, thank you, 27.',
    'United 1243 runway 09 cleared to land runway 27, thanks.',
    'United 1243 contact ground 121.9, see ya.',
    'United 77 contact Lakeside Departure 126.3, see you.',
    'United 1243 go around, not, thanks, correction, continue approach.',
    'United 1243 go around, correction, thank you.',
  ]) {
    assert(lakeTower.parse(transcript, planes).error, transcript);
  }
  const id = 'UAL 1243';
  assert.deepEqual(
    lakeTower.parse('United 1243 exit via Thanks, good day.', planes),
    { id, actions: [{ action: 'exit', exit: 'THANKS' }] },
  );
  assert.equal(
    lakeTower.addressedPilot('Can you hear us, United 1244? Thanks.', planes),
    undefined,
  );
  assert(
    lakeTower.parse('United 1243 continue approach, thanks.', {
      ...planes,
      duplicate: { ...planes[id], id: 'duplicate' },
    }).error,
  );
  const custom = { ...planes[id], callsign: 'GOOD DAY UNITED 1243' };
  assert.equal(
    lakeTower.parse('Good Day United 1243 continue, thanks.', { [id]: custom })
      .id,
    id,
  );
  assert(
    lakeTower.parse('Good Day, United 1243 continue, thanks.', {
      ...planes,
      duplicate: { ...custom, id: 'duplicate' },
    }).error,
  );
});

test('the same conversational framing works on tower, crossing and frequency instructions', () => {
  const { planes } = lakeTower.fresh();
  for (const [spoken, ordinary] of [
    [
      "United 77, that's correct, go ahead and cross runway zero nine.",
      'United 77 cross runway 09',
    ],
    [
      'United 77 yeah you can contact departure now',
      'United 77 contact departure',
    ],
    [
      'United 77, affirmative, please line up and wait runway 09',
      'United 77 runway 09 line up and wait',
    ],
    [
      'Okay, you may cross runway 09 then contact ground, United 77',
      'United 77 cross runway 09 then contact ground',
    ],
    [
      'United 1243, appreciate it, runway zero nine cleared to land',
      'United 1243 runway 09 cleared to land',
    ],
  ]) {
    const expected = lakeTower.parse(ordinary, planes);
    assert.ok(!expected.error, ordinary);
    assert.deepEqual(lakeTower.parse(spoken, planes), expected, spoken);
  }
  for (const rest of [
    'do not cross runway 09',
    'cross 09 or hold short 09',
    'cross 09 after the arrival',
    'cross 09?',
    'can you cross 09',
    'cross 09 hold short',
    'United 1243 cross 09',
    'contact departure 126.4',
  ]) {
    assert.ok(
      lakeTower.parse('United 77 yeah you can ' + rest, planes).error,
      rest,
    );
  }
});

test('a carrier named Crossway can still receive a nonsurface clearance', () => {
  const { planes } = lakeTower.fresh();
  const id = 'UAL 1243';
  planes[id].callsign = 'CROSSWAY 42';
  for (const transcript of [
    'Crossway 42 runway 09 cleared to land',
    'Runway 09 cleared to land, Crossway 42',
  ]) {
    assert.deepEqual(lakeTower.parse(transcript, planes), {
      id,
      action: 'land',
      runway: '09',
    });
  }
  assert.deepEqual(lakeTower.parse('Crossway 42 crossway runway 09', planes), {
    id,
    actions: [{ action: 'cross', runway: '09' }],
  });
});
