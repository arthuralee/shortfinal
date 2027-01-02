import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airport, scenario } from '../../certification/fixtures/valley.ts';
import { controllerIntentTransmission } from '../../radio/controller-transmission.ts';
import { superseded } from '../../radio/scheduling/frequency.ts';
import { readbackCue } from '../../radio/scheduling/readback-api.ts';
import { readbackKey } from '../../radio/scheduling/readbacks.ts';
import { register } from '../../scenarios/scenario.ts';
import { compileReadbackValidation } from '../../server/readback-validation.ts';
import { authorizeCue } from '../../server/voice.ts';
import { createSessions, session } from '../../session/registry.ts';
import { createShiftHost, type ShiftHost } from '../../session/shift-host.ts';
import { replayShift } from '../replay/recording.ts';
import type { SurfaceAction } from '../types.ts';

const sfo = session('sfoSchedule@810+30');
const transcript =
  'United nine zero one cross runway zero one left, cross runway zero one right, hold short runway two eight left.';
const actions: SurfaceAction[] = [
  { action: 'cross', runway: '01L' },
  { action: 'cross', runway: '01R' },
  { action: 'hold', runway: '28L' },
];

function advanceUntil(host: ShiftHost, done: () => boolean, seconds: number) {
  const deadline = host.view.t + seconds;
  while (!done() && host.view.t < deadline && !host.view.finished)
    host.advance(0.05);
  assert(done(), `Did not reach the expected phase by ${deadline}.`);
}

test('American 2358 can line up and wait while United 901 crosses 01R, but cannot start its takeoff without a conflict', () => {
  const tower = session('sfoSchedule@819+30');
  const host = createShiftHost(tower);
  const seat = host.connect('tower', 'local');
  const say = (transcript: string) => seat.send({ transcript });
  host.start();
  host.advance(205);
  const united = say(
    'United niner zero one cross runway 01L then cross runway 01R',
  );
  assert.equal(united.sequence, 1);
  host.advance(19);
  const american = say('American 2358 runway 01R line up and wait');
  assert.equal(american.sequence, 2);
  const crossing = host.view.planes[united.id];
  const waiting = host.view.planes[american.id];
  const score = host.view.score;
  host.advance(13);
  assert.equal(crossing.crossingRunway, '01R');
  assert.equal(waiting.phase, 'turning');
  assert.equal(host.view.conflicts, 0);
  host.advance(5);
  assert.equal(waiting.phase, 'lined');
  assert.equal(crossing.crossingRunway, '01R');
  assert(host.occupied('01R'));
  assert.equal(host.view.activeConflict, false);
  assert.equal(host.view.conflicts, 0);
  assert.equal(host.view.score, score);

  const early = host.snapshot().state;
  assert(tower.command(early, waiting.id, 'takeoff').text);
  tower.step(early, 0.05);
  assert.equal(early.conflicts, 1);
  assert(early.activeConflict);
  assert.match(early.events.at(-1).text, /Runway 01R conflict/);

  advanceUntil(host, () => !crossing.crossingRunway, 20);
  assert.equal(say('American 2358 runway 01R cleared for takeoff').sequence, 3);
  advanceUntil(host, () => waiting.phase === 'airborne', 60);
  const handoff = 'American twenty-three fifty eight contact NorCal.';
  assert.equal(host.preview(handoff)?.radio, 'departure');
  assert.equal(say(handoff).sequence, 4);
  assert.equal(waiting.controller, 'departure');
  assert.equal(host.view.conflicts, 0);
  const replay = replayShift(tower, host.view.recording);
  assert.equal(replay.conflicts, 0);
  assert.deepEqual(replay.planes, host.view.planes);
});

test('a single nineer at 09:17 clears United 901 across 01L only', () => {
  const host = createShiftHost(sfo);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(9 * 60 + 17);
  const plane = Object.values(host.view.planes).find(
    (p) => p.flight === 'UAL901',
  );
  assert.ok(plane);
  assert.equal(plane.holdShortRunway, '01L');
  const transcript =
    'United nineer zero one, San Francisco Tower, cross runway zero one left. Hold short runway zero one right.';
  for (const number of [
    'nineer one',
    'nineer zero two',
    'nineer zero one nineer',
    'nine nineer zero one',
  ]) {
    const wrong = transcript.replace('nineer zero one', number);
    assert.equal(sfo.addressedPilot(wrong, host.view.planes), undefined, wrong);
    assert.equal(host.preview(wrong), undefined, wrong);
    assert.ok(seat.send({ transcript: wrong }).error, wrong);
  }
  assert.equal(host.playerCommands, 0);
  const preview = host.preview(transcript);
  assert.equal(preview?.id, plane.id);
  assert.equal(
    preview.text,
    'Cross zero one left, hold short zero one right, United nine zero one.',
  );
  const only = 'United 901 Heavy, cross 1L only and hold short of runway 1R';
  assert.deepEqual(host.preview(only), preview);
  assert.deepEqual(host.preview(only.replace('cross', 'crossway')), preview);
  for (const instruction of [
    'cross 1L only',
    'cross 1L only cross 1R',
    'cross 1L only hold short 1R then cross 1R',
    'cross 1L only hold short 28L',
    'cross 1L only hold short 1R contact ground',
    'cross 1L cross 1R only hold short 28L',
    'cross 1L crossway 1R only hold short 28L',
  ]) {
    const wrong = 'United 901, ' + instruction;
    assert.equal(host.preview(wrong), undefined, wrong);
    const rejected = seat.send({ transcript: wrong });
    assert.equal(rejected.sequence, undefined);
    assert.equal(
      rejected.resolveInstruction?.('cross 1L hold short 1R').sequence,
      undefined,
    );
    assert.equal(host.playerCommands, 0);
  }
  const result = seat.send({ transcript });
  assert.equal(result.sequence, 1);
  assert.equal(result.text, preview.text);
  assert.equal(plane.crossingRunway, '01L');
  advanceUntil(
    host,
    () => plane.holdShortRunway === '01R' && plane.phase === 'holdingCross',
    90,
  );
  assert.equal(plane.crossingRunway, undefined);
  assert.equal(host.playerCommands, 1);
});

test('United 901 accepts the recorded clearance once by voice or click and holds short after both crossings', () => {
  const voice = createShiftHost(sfo);
  const click = createShiftHost(sfo);
  for (const host of [voice, click]) {
    host.start();
    host.advance(542);
  }
  const { id } = voice.view.schedule.find(({ flight }) => flight === 'UAL901');
  const airplane = voice.view.planes[id];
  const clickAirplane = click.view.planes[id];
  const talk = voice.connect('tower', 'voice');
  const button = click.connect('tower', 'click');
  assert.equal(airplane.holdShortRunway, '01L');

  const before = voice.snapshot().state;
  for (const line of [
    'United 901 cross 01R, cross 01L, hold short 28L',
    'United 901 cross 01L, cross 28L',
    'United 901 cross 01L, cross 01R, cross 28L',
    'United 901 cross 01L, hold short 28L',
    'United 901 cross 01L, cross 01R, hold short 28R',
    'United 901 cross 01L, hold short 01R, cross 01R',
    'United 902 cross 01L, cross 01R, hold short 28L',
    'United niner zero two cross 01L, cross 01R, hold short 28L',
    'United niner one cross 01L, cross 01R, hold short 28L',
  ]) {
    assert.equal(voice.preview(line), undefined, line);
    assert(talk.send({ transcript: line }).error, line);
    assert.deepEqual(voice.view.planes, before.planes);
    assert.deepEqual(voice.view.recording, before.recording);
  }
  assert.equal(voice.playerCommands, 0);
  assert.match(
    sfo.parse(transcript, {
      ...voice.view.planes,
      'second-flight': {
        ...airplane,
        id: 'second-flight',
        holdShortRunway: '01R',
      },
    }).error,
    /more than one callsign/i,
  );

  const preview = voice.preview(transcript);
  assert(preview);
  const logged =
    'You United nineer zero one cross runway zero one left, cross runway zero one right, hold short two eight left.';
  assert.equal(sfo.addressedPilot(logged, voice.view.planes), id);
  assert.deepEqual(voice.preview(logged), preview);
  for (const variant of ['niner', '9er', '9-er']) {
    assert.deepEqual(
      voice.preview(transcript.replace('nine', variant)),
      preview,
    );
  }
  assert.deepEqual(voice.view.planes, before.planes);
  assert.deepEqual(voice.view.recording, before.recording);
  assert.deepEqual(preview.crossingRunways, ['01L', '01R']);
  assert.equal(preview.holdRunway, '28L');
  assert.equal(
    preview.text,
    'Cross zero one left, cross zero one right, hold short two eight left, United nine zero one.',
  );
  const option = click
    .actionOptions(clickAirplane)
    .find((intent) => 'actions' in intent && intent.actions.length === 3);
  assert.deepEqual(option, { actions });
  const order = controllerIntentTransmission(
    clickAirplane,
    option,
    sfo.mission,
  );
  assert(order);
  assert.equal(authorizeCue(order.cue)?.text, order.text);
  assert.deepEqual(sfo.parse(order.text, click.view.planes), { id, actions });
  const result = talk.send({ transcript: logged });
  assert.equal(result.sequence, 1);
  assert.equal(result.text, preview.text);
  assert.ok(
    voice.view.events.some(
      (e) => e.kind === 'tx' && e.text === 'YOU · ' + logged,
    ),
  );
  assert.equal(button.send({ id, intent: option }).text, result.text);
  const reordered = click.snapshot().state;
  reordered.planes = Object.fromEntries(
    Object.entries(reordered.planes).reverse(),
  );
  assert.equal(airplane.crossingRunway, '01L');
  assert(voice.occupied('01L'));
  assert(!voice.occupied('01R'));

  const first = [airplane.x, airplane.z];
  advanceUntil(voice, () => airplane.phase === 'taxiIn', 60);
  assert(!voice.occupied('01L'));
  assert(!voice.occupied('01R'));
  assert.notDeepEqual([airplane.x, airplane.z], first);
  assert(airplane.motion.route.length > 0);
  assert.deepEqual(airplane.surfacePlan, actions.slice(1));
  advanceUntil(voice, () => airplane.crossingRunway === '01R', 60);
  assert(!voice.occupied('01L'));
  assert(voice.occupied('01R'));
  advanceUntil(voice, () => airplane.phase === 'holding', 200);
  assert.equal(airplane.rwy, '28L');
  assert.equal(airplane.controller, 'tower');
  assert.equal(airplane.surfacePlan, undefined);
  assert.equal(airplane.crossingRunway, undefined);
  assert.equal(airplane.spd, 0);
  assert.equal(airplane.clear, null);
  assert(!voice.occupied('28L'));
  assert.equal(voice.playerCommands, 1);
  const departureEvents = voice.view.events
    .slice(before.events.length)
    .filter((event) => event.id === id);
  assert.deepEqual(
    departureEvents.filter(({ radio }) => radio && radio !== 'again'),
    [preview],
  );
  assert.deepEqual(
    departureEvents
      .filter(({ text }) => text.endsWith('crossed and clear.'))
      .map(({ text }) => text),
    ['Runway 01L crossed and clear.', 'Runway 01R crossed and clear.'],
  );
  click.advance((voice.tick - click.tick) / 20);
  assert.equal(click.playerCommands, 1);
  assert.deepEqual(click.view.recording, voice.view.recording);
  assert.deepEqual(click.view.planes, voice.view.planes);
  while (reordered.recording.ticks < voice.tick) sfo.step(reordered, 0.05);
  assert.deepEqual(reordered.planes, voice.view.planes);
  assert.deepEqual(
    replayShift(sfo, voice.view.recording).planes,
    voice.view.planes,
  );
});

test('United 901 can confirm lineup on 28L with a complete clearance after a misheard command', () => {
  const host = createShiftHost(sfo, 'tower', () => true);
  const seat = host.connect('tower', 'local');
  host.start();
  host.advance(542);
  assert.equal(seat.send({ transcript }).sequence, 1);
  host.finishReadback(host.view.events.at(-1)!);
  host.advance(239);
  const p = Object.values(host.view.planes).find((p) => p.flight === 'UAL901')!;
  assert.equal(p.phase, 'holding');
  const clarify = seat.send({
    transcript: 'United nine zero one, runway two eight left, land and wait.',
  });
  assert.match(clarify.text ?? '', /Confirm line up and wait/i);
  assert.equal(clarify.sequence, undefined);
  host.advance(12);
  const confirmation =
    'United nine zero one affirmative runway two eight left line up and wait.';
  const preview = host.preview(confirmation);
  assert.equal(preview?.radio, 'lineup');
  assert.deepEqual(
    preview,
    host.preview(
      'United niner zero one runway two eight left line up and wait.',
    ),
  );
  const result = seat.send({ transcript: confirmation });
  assert.equal(result.dialogue, undefined);
  assert.equal(result.sequence, 2);
  const readback = host.view.events.at(-1)!;
  assert.equal(readback.radio, 'lineup');
  assert.equal(readback.rwy, '28L');
  assert.equal(readback.id, p.id);
  host.advance(2);
  assert.equal(p.phase, 'holding');
  host.finishReadback(readback);
  host.advance(1);
  assert.equal(p.phase, 'turning');
  assert.equal(p.clear, 'lineup');
});

test('ordered readback cues require the flight, recorded window, contiguous crossings, and any final hold', () => {
  const { id } = sfo.fresh().schedule.find(({ flight }) => flight === 'UAL901');
  const cue = readbackCue(sfo.mission.id, {
    kind: 'clearance',
    text: '',
    id,
    radio: 'crossSequence',
    rwy: '28L',
    crossingRunways: ['01L', '01R'],
    holdRunway: '28L',
  });
  const line = authorizeCue(cue);
  assert(line);
  const matches = compileReadbackValidation(line.text, line.readbackContext);
  assert(matches('Cross 01L, cross 01R, hold short 28L, United 901.'));
  assert(!matches('Cross 01L, hold short 28L, United 901.'));
  assert(!matches('Cross 01R, cross 01L, hold short 28L, United 901.'));
  assert(!matches(line.text.replace('nine zero one', 'nine zero two')));
  assert(!matches(line.text.replace('hold short two eight left ', '')));
  const omittedHold = { ...cue, holdRunway: undefined };
  const reversed = { ...cue, crossingRunways: ['01R', '01L'] };
  assert(authorizeCue(omittedHold));
  for (const bad of [
    reversed,
    { ...cue, id: 'UAL901' },
    { ...cue, scenario: 'sfoSchedule@810+5' },
    { ...cue, rwy: '01L' },
    { ...cue, radio: 'crossHold' },
    { ...cue, cause: 'ground-return' },
    { ...cue, phrasing: 'brief' },
    { ...cue, crossingRunways: ['01L'] },
    { ...cue, crossingRunways: ['01L', '28L'] },
    { ...cue, crossingRunways: ['01L', null] },
    { ...cue, crossingRunways: { 0: '01L', 1: '01R' } },
    { ...cue, holdRunway: '28R' },
    { ...cue, holdRunway: '01R' },
    { ...cue, text: 'Unreviewed text.' },
  ])
    assert.equal(authorizeCue(bad), null, JSON.stringify(bad));
  assert.notEqual(readbackKey(cue), readbackKey(omittedHold));
  assert.notEqual(readbackKey(cue), readbackKey(reversed));
  assert.equal(readbackKey(cue), readbackKey(structuredClone(cue)));
  assert.equal(
    superseded({ ...cue, radio: 'departureCrossingCheckIn' }, cue),
    'answered',
  );
});

test('Valley departure follows three crossings or stops at the first uncleared pavement', () => {
  const field = airport();
  field.ground = {
    turns: {
      apron: ['far'],
      far: ['toNear'],
      toNear: ['near'],
      near: ['toPrimary'],
      toPrimary: ['primary'],
      primary: ['queue'],
    },
    segments: {
      apron: [
        [500, -530],
        [500, -470],
      ],
      far: [
        [500, -470],
        [500, -330],
      ],
      toNear: [
        [500, -330],
        [500, -255],
      ],
      near: [
        [500, -255],
        [500, -140],
      ],
      toPrimary: [
        [500, -140],
        [500, -75],
      ],
      primary: [
        [500, -75],
        [500, 75],
      ],
      queue: [
        [500, 75],
        [675, 255],
      ],
    },
    crossings: { far: '25', near: '26', primary: '27' },
    staging: {
      '18': { start: 'apron', entries: ['queue'] },
    },
    stands: {},
  };
  const id = 'valley-departure';
  const definition = scenario(field, [
    { id, callsign: 'UAL 55', rwy: '18', due: 0, type: 'DH8D', color: '#fff' },
  ]);
  const registry = register([definition]);
  const tower = createSessions(registry)(definition.id);
  const through = createShiftHost(tower);
  const stop = createShiftHost(tower);
  for (const host of [through, stop]) {
    host.start();
    const airplane = host.view.planes[id];
    advanceUntil(host, () => airplane.holdShortRunway === '25', 60);
  }
  assert.equal(
    through.preview('United 55 cross runway 25, cross runway 27'),
    undefined,
  );
  const throughTower = through.connect('tower', 'through');
  const stopTower = stop.connect('tower', 'stop');
  const three = 'United 55 cross runway 25, cross runway 26, cross runway 27';
  const preview = through.preview(three);
  assert(preview);
  assert.deepEqual(preview.crossingRunways, ['25', '26', '27']);
  const cue = readbackCue(definition.id, preview);
  assert(authorizeCue(cue, registry));
  assert.equal(
    authorizeCue({ ...cue, crossingRunways: ['25', '27'] }, registry),
    null,
  );
  assert.equal(throughTower.send({ transcript: three }).sequence, 1);
  assert.equal(
    stopTower.send({
      transcript:
        'United 55 cross runway 25, cross runway 26, hold short runway 27',
    }).sequence,
    1,
  );
  advanceUntil(
    through,
    () => through.view.planes[id].crossingRunway === '27',
    150,
  );
  assert(through.occupied('27'));
  assert(through.occupied('09'));
  advanceUntil(through, () => through.view.planes[id].phase === 'holding', 100);
  assert(!through.occupied('09'));
  assert.equal(through.playerCommands, 1);
  assert.deepEqual(
    through.view.events
      .filter(({ radio }) => radio)
      .map(({ radio, rwy }) => [radio, rwy]),
    [
      ['departureCrossingCheckIn', '25'],
      ['crossSequence', '18'],
      ['departureCheckIn', '18'],
    ],
  );
  stop.advance(through.view.t - stop.view.t);
  const held = stop.view.planes[id];
  assert.equal(held.phase, 'holdingCross');
  assert.equal(held.holdShortRunway, '27');
  assert.equal(held.crossingRequest, '27');
  assert.equal(held.crossingRunway, undefined);
  assert.equal(held.spd, 0);
  assert(!stop.occupied('27'));
  assert.deepEqual(
    stop.view.events.filter(({ radio }) => radio).map(({ radio }) => radio),
    ['departureCrossingCheckIn', 'crossSequence'],
  );
  assert.equal(
    stopTower.send({ transcript: 'United 55 cross runway 27' }).sequence,
    2,
  );
  assert.equal(held.crossingRunway, '27');
  assert.equal(stop.view.events.at(-1)?.radio, 'cross');
});
