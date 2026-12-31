import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTowerRadio } from '../realtime.ts';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const cue = (id: string, station = 'tower') => ({
  scenario: 'sfoPacific',
  id,
  station,
  action: 'land',
});
const dialogue = {
  scenario: 'sfoPacific',
  id: 'PILOT',
  dialogue: {
    transmission: 'Say again',
    situation: {
      phase: 'final',
      clearance: null,
      altitudeAgl: 1000,
      speedKnots: 130,
      onRunway: null,
      holdingShort: null,
      nextExit: null,
      exitTaxiway: null,
      destination: null,
      distanceFinalNm: 3,
    },
    textOnly: true,
  },
};
const wav = (marker = 1, headers?: HeadersInit) =>
  new Response(new Uint8Array(46).fill(marker), { headers });
const param = () => ({
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
});

class Audio extends EventTarget {
  static context: Audio;
  state = 'running';
  destination = {};
  currentTime = 0;
  sampleRate = 24000;
  voices = [];
  constructor() {
    super();
    Audio.context = this;
  }
  change(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
  async decodeAudioData(audio: ArrayBuffer) {
    return { duration: 1, marker: new Uint8Array(audio)[0] };
  }
  createBuffer(_, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const context = this;
    return {
      ...this.node(),
      start() {
        if (this.buffer.marker) context.voices.push(this);
      },
      stop() {
        this.stopped = true;
        this.onended?.();
      },
    };
  }
  node() {
    return {
      connect(out) {
        return out;
      },
      disconnect() {},
      frequency: param(),
      Q: param(),
      gain: param(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    };
  }
  createBiquadFilter = this.node;
  createGain = this.node;
  createDynamicsCompressor = this.node;
  createWaveShaper = this.node;
}

function makeRadio(
  request: (path: string, options: RequestInit) => Promise<Response>,
  status = Promise.resolve(Response.json({ enabled: true })),
) {
  Object.assign(globalThis, { window: { AudioContext: Audio } });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: {} },
  });
  Object.assign(globalThis, {
    fetch: (path, options) =>
      path.endsWith('/status') ? status : request(path, options),
  });
  let available;
  const ready = new Promise<boolean>((resolve) => (available = resolve));
  const terminal = [],
    source = [],
    metrics = [];
  const radio = createTowerRadio({
    onStatus() {},
    onTranscript() {},
    onAvailability: available,
    onVoiceSource: (...args) => source.push(args),
    onMetric: (...args) => metrics.push(args),
  });
  return {
    radio,
    ready,
    terminal,
    source,
    metrics,
    state: (id: string) => (state: string, reason?: string) => {
      if (state !== 'generating') terminal.push([id, state, reason]);
    },
  };
}
const deferred = <T>() => {
  let resolve, reject;
  const promise = new Promise<T>((accept, deny) => {
    resolve = accept;
    reject = deny;
  });
  return { promise, resolve, reject };
};

test('reports every disabled or failed status admission once without a readback', async () => {
  for (const [response, reason] of [
    [Response.json({ enabled: false }), 'missing_key'],
    [new Response(null, { status: 503 }), 'status_unavailable'],
  ]) {
    const status = deferred<Response>();
    const { radio, ready, terminal, state } = makeRadio(
      () => assert.fail('No provider request expected'),
      status.promise,
    );
    assert(radio.say(cue('waiting'), undefined, { onState: state('waiting') }));
    status.resolve(response);
    assert.equal(await ready, false);
    assert.equal(
      radio.say(cue('disabled'), undefined, { onState: state('disabled') }),
      false,
    );
    radio.silence();
    assert.deepEqual(terminal, [
      ['waiting', 'unavailable', reason],
      ['disabled', 'unavailable', reason],
    ]);
  }
});

test('times out a stalled radio status and ignores a late enable response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const status = deferred<Response>();
  const { radio, ready, terminal, state } = makeRadio(
    () => assert.fail('No provider request expected'),
    status.promise,
  );
  radio.say(cue('waiting'), undefined, { onState: state('waiting') });
  t.mock.timers.tick(5000);
  assert.equal(await ready, false);
  status.resolve(Response.json({ enabled: true }));
  await flush();
  assert.equal(
    radio.say(cue('after timeout'), undefined, {
      onState: state('after timeout'),
    }),
    false,
  );
  assert.deepEqual(terminal, [
    ['waiting', 'unavailable', 'status_unavailable'],
    ['after timeout', 'unavailable', 'status_unavailable'],
  ]);
});

test('keeps priority FIFO, pairs controller and pilot, and bounds a locked queue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const requested = [];
  const { radio, ready, terminal, state } = makeRadio(async (_, options) => {
    const { id, station } = JSON.parse(String(options.body));
    requested.push(station === 'pilot' ? id + '-pilot' : id);
    return wav(requested.length);
  });
  await ready;
  for (const [id, priority, station] of [
    ['routine-1', 'routine'],
    ['normal-1', 'normal'],
    ['pair', 'normal'],
    ['urgent-1', 'urgent'],
    ['pair', 'urgent', 'pilot'],
    ['urgent-2', 'urgent'],
    ['normal-2', 'normal'],
    ['routine-2', 'routine'],
    ['routine-3', 'routine'],
    ['normal-3', 'normal'],
  ] as const) {
    const label = station ? id + '-pilot' : id;
    radio.say(cue(id, station), undefined, { priority, onState: state(label) });
  }
  assert.deepEqual(requested, []);
  assert.deepEqual(terminal, [
    ['routine-3', 'dropped', 'queue_full'],
    ['routine-2', 'dropped', 'queue_full'],
  ]);
  radio.unlock();
  for (let i = 0; i < 8; i++) {
    await flush();
    const voice = Audio.context.voices[i];
    assert(voice, 'next readback should be scheduled');
    voice.onended();
    await flush();
    t.mock.timers.tick(120);
  }
  assert.deepEqual(requested, [
    'urgent-1',
    'pair',
    'pair-pilot',
    'urgent-2',
    'normal-1',
    'normal-2',
    'normal-3',
    'routine-1',
  ]);
  assert.deepEqual(
    terminal.slice(2).map(([id, delivery]) => [id, delivery]),
    requested.map((id) => [id, 'completed']),
  );
});

test('expires routine calls during acceleration and other pending calls even without audio', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { radio, ready, terminal, state } = makeRadio(() =>
    assert.fail('No provider request expected'),
  );
  await ready;
  radio.say(cue('routine'), undefined, {
    priority: 'routine',
    onState: state('routine'),
  });
  radio.say(cue('normal'), undefined, { onState: state('normal') });
  t.mock.timers.tick(5100);
  radio.setSpeed(4);
  assert.deepEqual(terminal, [['routine', 'expired', 'queue_timeout']]);
  t.mock.timers.tick(14900);
  assert.deepEqual(terminal, [
    ['routine', 'expired', 'queue_timeout'],
    ['normal', 'expired', 'queue_timeout'],
  ]);
  radio.unlock();
  assert.equal(terminal.length, 2);
});

test('current check-ins survive the routine deadline and get the next gap after urgent traffic', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const { scenario, radio: report, rwy } of [
    { scenario: 'sfoSchedule@shift-peak', radio: 'visual', rwy: '28L' },
    { scenario: 'lake', radio: 'groundTaxiRequest', rwy: '09' },
  ]) {
    const requests = [];
    const heard = [];
    const { radio, ready, terminal, state } = makeRadio(async (_, options) => {
      requests.push(JSON.parse(String(options.body)).id);
      return wav(requests.length);
    });
    await ready;
    radio.setSpeed(8);
    radio.say(
      { scenario, id: 'arrival', radio: report, rwy },
      (audible) => {
        if (audible) heard.push('arrival');
      },
      { priority: 'routine', current: () => true, onState: state('arrival') },
    );
    t.mock.timers.tick(2600);
    radio.say(cue('normal'), undefined, { onState: state('normal') });
    radio.say(cue('urgent'), undefined, {
      priority: 'urgent',
      onState: state('urgent'),
    });
    assert.deepEqual(terminal, []);
    radio.unlock();
    for (let i = 0; i < 3; i++) {
      await flush();
      const voice = Audio.context.voices[i];
      assert(voice);
      Audio.context.currentTime += 0.1;
      t.mock.timers.tick(100);
      Audio.context.currentTime += 2;
      voice.onended();
      t.mock.timers.tick(200);
      await flush();
      t.mock.timers.tick(200);
    }
    assert.deepEqual(requests, ['urgent', 'arrival', 'normal']);
    assert.deepEqual(
      terminal.map(([id, delivery]) => [id, delivery]),
      [
        ['urgent', 'completed'],
        ['arrival', 'completed'],
        ['normal', 'completed'],
      ],
    );
    assert.deepEqual(heard, ['arrival']);
    radio.silence();
  }
});

test('retires a recovered check-in when stale, answered, or past its absolute deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const [mode, terminalState, reason] of [
    ['answer', 'dropped', 'answered'],
    ['gone', 'dropped', 'stale_report'],
    ['locked', 'expired', 'queue_timeout'],
  ]) {
    const requests = [];
    const { radio, ready, terminal, state } = makeRadio(async (_, options) => {
      requests.push(JSON.parse(String(options.body)).radio);
      return wav();
    });
    await ready;
    radio.setSpeed(4);
    let current = true;
    const checkIn = {
      scenario: 'valley',
      id: 'departure',
      radio: 'departureCheckIn',
      rwy: '22',
    };
    radio.say(checkIn, () => assert.fail('obsolete check-in playback'), {
      priority: 'routine',
      current: () => current,
      onState: state('check-in'),
    });
    t.mock.timers.tick(5100);
    assert.deepEqual(terminal, []);
    if (mode === 'gone') current = false;
    if (mode === 'answer') radio.say({ ...checkIn, radio: 'takeoff' });
    if (mode === 'locked') t.mock.timers.tick(24900);
    radio.unlock();
    await flush();
    assert.deepEqual(requests, mode === 'answer' ? ['takeoff'] : []);
    assert.deepEqual(terminal, [['check-in', terminalState, reason]]);
    radio.silence();
  }
});

test('drops superseded landing clearances before a go-around is read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const requests = [];
  const { radio, ready, terminal, state } = makeRadio(async (_, options) => {
    requests.push(JSON.parse(String(options.body)));
    return wav();
  });
  await ready;
  radio.say(cue('same flight'), undefined, {
    onState: state('cleared to land'),
  });
  radio.say(
    { scenario: 'sfoPacific', id: 'same flight', radio: 'land' },
    undefined,
    {
      onState: state('landing readback'),
    },
  );
  radio.say({ ...cue('same flight'), action: 'around' }, undefined, {
    priority: 'urgent',
    onState: state('go around'),
  });
  radio.say(
    { scenario: 'sfoPacific', id: 'same flight', radio: 'goAround' },
    undefined,
    {
      priority: 'urgent',
      onState: state('going around'),
    },
  );
  radio.unlock();
  await flush();
  assert.deepEqual(
    requests.map(({ action, radio }) => action ?? radio),
    ['around', 'goAround'],
  );
  assert.deepEqual(terminal, [
    ['cleared to land', 'dropped', 'superseded_by_go_around'],
    ['landing readback', 'dropped', 'superseded_by_go_around'],
  ]);
  radio.silence();
});

test('deduplicates in-flight approved WAVs with independent terminals and never shares dialogue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const pending = deferred<Response>();
  const requests = [];
  const { radio, ready, terminal, state, metrics } = makeRadio(
    (path, options) => {
      requests.push({ path, signal: options.signal });
      if (path.endsWith('/reply'))
        return Promise.resolve(Response.json({ text: 'Affirm, pilot.' }));
      return pending.promise;
    },
  );
  await ready;
  radio.unlock();
  radio.say(cue('identical'), undefined, { onState: state('first') });
  radio.say(cue('identical'), undefined, { onState: state('second') });
  assert.equal(requests.length, 1);
  pending.resolve(wav());
  await flush();
  Audio.context.voices[0].onended();
  await flush();
  t.mock.timers.tick(45);
  await flush();
  assert.equal(Audio.context.voices.length, 2);
  radio.silence('muted');
  const replies = [];
  const onSpeech = (...args) => replies.push(args);
  radio.say(dialogue, onSpeech, { onState: state('dialogue 1') });
  radio.say(dialogue, onSpeech, { onState: state('dialogue 2') });
  await flush();
  assert.equal(
    requests.filter(({ path }) => path.endsWith('/reply')).length,
    2,
  );
  assert.deepEqual(replies, [
    [false, 'Affirm, pilot.'],
    [false, 'Affirm, pilot.'],
  ]);
  assert.deepEqual(terminal, [
    ['first', 'completed', undefined],
    ['second', 'interrupted', 'muted'],
    ['dialogue 1', 'completed', undefined],
    ['dialogue 2', 'completed', undefined],
  ]);
  assert(metrics.some(([key]) => key === 'readback_inflight_hit'));
});

test('settles a provider failure while audio is paused, and ignores a stale result after shift reset', async () => {
  const replies = [];
  const { radio, ready, terminal, state, metrics, source } = makeRadio(
    (_, options) => {
      const pending = deferred<Response>();
      replies.push({ ...pending, signal: options.signal });
      return pending.promise;
    },
  );
  await ready;
  radio.unlock();
  radio.say(cue('during suspend'), undefined, { onState: state('failure') });
  Audio.context.change('suspended');
  replies[0].resolve(
    Response.json(
      { code: 'radio_busy' },
      {
        status: 429,
        headers: {
          'X-Radio-Usage':
            '{"synthesis":1,"estimatedUsd":0.001,"malformed":"x"}',
        },
      },
    ),
  );
  await flush();
  assert.deepEqual(terminal, [['failure', 'unavailable', 'radio_busy']]);
  assert.deepEqual(source.at(-1), ['unavailable', 'radio_busy']);
  assert.deepEqual(metrics, [
    ['radio_request'],
    ['radio_response'],
    ['synthesis', 1],
    ['estimatedUsd', 0.001],
  ]);
  Audio.context.change('running');
  radio.say(cue('same flight'), undefined, { onState: state('old') });
  radio.resetShift();
  assert(replies[1].signal.aborted);
  radio.say(cue('same flight'), undefined, { onState: state('new') });
  replies[1].resolve(wav(7, { 'X-Radio-Usage': '{"synthesis":10}' }));
  replies[2].resolve(wav(8));
  await flush();
  assert.deepEqual(
    Audio.context.voices.map(({ buffer }) => buffer.marker),
    [8],
  );
  assert.deepEqual(metrics, [
    ['radio_request'],
    ['radio_response'],
    ['synthesis', 1],
    ['estimatedUsd', 0.001],
    ['radio_request'],
    ['radio_interrupted'],
    ['radio_request'],
    ['radio_response'],
  ]);
  radio.silence('paused');
  assert.deepEqual(terminal, [
    ['failure', 'unavailable', 'radio_busy'],
    ['old', 'interrupted', 'shift_reset'],
    ['new', 'interrupted', 'paused'],
  ]);
});

test('retries decoding buffered WAV after a temporary audio interruption', async () => {
  const firstDecode = deferred<AudioBuffer>();
  let requests = 0,
    decodes = 0;
  const { radio, ready, terminal, state } = makeRadio(async () => {
    requests++;
    return wav(3);
  });
  await ready;
  radio.unlock();
  const context = Audio.context;
  const decode = context.decodeAudioData.bind(context);
  context.decodeAudioData = (buffer) =>
    ++decodes === 1 ? firstDecode.promise : decode(buffer);
  radio.say(cue('buffered call'), undefined, {
    onState: state('buffered call'),
  });
  await flush();
  assert.equal(decodes, 1);
  context.change('interrupted');
  firstDecode.reject(new Error('Audio changed while decoding.'));
  await flush();
  assert.deepEqual(terminal, []);
  context.change('running');
  await flush();
  assert.equal(requests, 1);
  assert.equal(decodes, 2);
  assert.deepEqual(
    context.voices.map(({ buffer }) => buffer.marker),
    [3],
  );
  radio.silence();
});

test('times out a stuck readback and leaves the next queued call playable', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const pending = deferred<Response>();
  const requests = [];
  const { radio, ready, terminal, state } = makeRadio((_, options) => {
    requests.push(options.signal);
    return requests.length === 1 ? pending.promise : Promise.resolve(wav(2));
  });
  await ready;
  radio.unlock();
  radio.say(cue('timeout'), undefined, { onState: state('timeout') });
  radio.say(cue('next'), undefined, { onState: state('next') });
  await flush();
  assert.deepEqual(Audio.context.voices, []);
  t.mock.timers.tick(9500);
  await flush();
  assert(requests[0].aborted);
  assert.deepEqual(terminal, [['timeout', 'unavailable', 'provider_timeout']]);
  assert.deepEqual(
    Audio.context.voices.map(({ buffer }) => buffer.marker),
    [2],
  );
  radio.silence();
});

test('budget exhaustion delivers generated dialogue text and cancels all other paid work', async () => {
  const pending = [];
  const { radio, ready, terminal, state, source } = makeRadio((_, options) => {
    const response = deferred<Response>();
    pending.push({ ...response, signal: options.signal });
    return response.promise;
  });
  const text = [];
  await ready;
  radio.unlock();
  radio.say(dialogue, (...args) => text.push(args), {
    onState: state('dialogue'),
  });
  radio.say(cue('prefetch'), undefined, { onState: state('prefetch') });
  radio.say(cue('pending'), undefined, { onState: state('pending') });
  pending[0].resolve(
    Response.json({ text: 'Affirm.', code: 'radio_budget_exhausted' }),
  );
  await flush();
  assert.deepEqual(text, [[false, 'Affirm.']]);
  assert(pending[1].signal.aborted);
  assert.equal(
    radio.say(cue('blocked'), undefined, { onState: state('blocked') }),
    false,
  );
  assert.equal(pending.length, 2);
  assert.deepEqual(
    terminal,
    ['dialogue', 'prefetch', 'pending', 'blocked'].map((id) => [
      id,
      'unavailable',
      'radio_budget_exhausted',
    ]),
  );
  assert.deepEqual(source, [['unavailable', 'radio_budget_exhausted']]);
});

test('a delayed traffic report is retired once if the runway clears before playback', async () => {
  const pending = deferred<Response>();
  const { radio, ready, terminal, state } = makeRadio(() => pending.promise);
  await ready;
  radio.unlock();
  let traffic = true;
  radio.say(
    {
      id: 'arrival',
      scenario: 'practice',
      radio: 'runwayTraffic',
      rwy: '09',
      cause: 'traffic-on-runway',
    },
    undefined,
    { priority: 'urgent', current: () => traffic, onState: state('report') },
  );
  traffic = false;
  pending.resolve(wav());
  await flush();
  assert.deepEqual(terminal, [['report', 'dropped', 'stale_report']]);
  assert.equal(Audio.context.voices.length, 0);
  radio.silence();
});

test('dialogue proposals are delivered once without speech, reuse, or a spurious playback failure', async () => {
  const instruction = 'contact departure';
  const advisories = ['Traffic  near the ramp', 'CAUTION birds overhead.'];
  const requests = [];
  const { radio, ready, terminal, state, source } = makeRadio(async (path) => {
    requests.push(path);
    return Response.json(
      requests.length === 1 ? { instruction } : { instruction, advisories },
    );
  });
  await ready;
  radio.unlock();
  const proposals = [];
  for (const textOnly of [false, true]) {
    radio.say(
      { ...dialogue, dialogue: { ...dialogue.dialogue, textOnly } },
      () => assert.fail('unexpected speech'),
      {
        onState: state(String(textOnly)),
        onInstruction: (words, quotes) => proposals.push([words, quotes]),
      },
    );
    await flush();
  }
  assert.deepEqual(proposals, [
    [instruction, undefined],
    [instruction, advisories],
  ]);
  assert.deepEqual(terminal, [
    ['false', 'completed', 'instruction'],
    ['true', 'completed', 'instruction'],
  ]);
  assert.equal(requests.length, 2);
  assert.equal(Audio.context.voices.length, 0);
  assert(!source.some(([name]) => name === 'unavailable'));
});

test('stale or malformed dialogue results cannot submit commands', async () => {
  const instruction = 'contact departure';
  const advisories = ['Traffic near the ramp'];
  const command = { instruction, advisories };
  const invalid = ['unavailable', 'invalid_reply'];
  for (const [mode, payload, expected] of [
    ['reset', command, ['interrupted', 'shift_reset']],
    ['silence', command, ['interrupted', 'silenced']],
    ['stale', command, ['dropped', 'stale_report']],
    ['mixed', { ...command, text: 'Affirm.' }, invalid],
    ['empty', { instruction: '  ' }, invalid],
    ['malformed', { instruction: [instruction] }, invalid],
    ['null advisories', { instruction, advisories: null }, invalid],
    ['string advisory', { instruction, advisories: advisories[0] }, invalid],
    [
      'numeric advisory',
      { instruction, advisories: [...advisories, 5] },
      invalid,
    ],
    [
      'blank advisory',
      { instruction, advisories: [...advisories, '  '] },
      invalid,
    ],
    ['unpaired advisories', { advisories }, invalid],
    ['question', { text: 'Affirm.' }, ['completed', undefined]],
  ] as const) {
    const pending = deferred<Response>();
    const { radio, ready, terminal, state } = makeRadio(() => pending.promise);
    await ready;
    let current = true;
    const proposals = [];
    radio.say(dialogue, undefined, {
      current: () => current,
      onState: state(mode),
      onInstruction: (words) => proposals.push(words),
    });
    if (mode === 'reset') radio.resetShift();
    if (mode === 'silence') radio.silence();
    if (mode === 'stale') current = false;
    pending.resolve(Response.json(payload));
    await flush();
    assert.deepEqual(proposals, [], mode);
    assert.deepEqual(terminal, [[mode, ...expected]], mode);
  }
});

test('say again yields to other pilot calls in either order and only the last lone clarification plays', async () => {
  for (const [calls, expected] of [
    [['again', 'again', 'departure'], ['departure']],
    [['land', 'again'], ['land']],
    [['again', 'visual'], ['visual']],
    [['again', 'again'], ['again']],
    [['again'], ['again']],
    [['verifyTaxiRoute', 'groundTaxi'], ['groundTaxi']],
    [['repeatTransfer', 'departure'], ['departure']],
    [['callCutOff', 'land'], ['land']],
  ]) {
    const requests = [];
    const { radio, ready, state, terminal } = makeRadio(async (_, options) => {
      requests.push(JSON.parse(String(options.body)).radio);
      return wav();
    });
    await ready;
    for (const [index, key] of calls.entries()) {
      radio.say(
        { scenario: 'valley', id: String(index), radio: key },
        undefined,
        { onState: state(String(index)) },
      );
    }
    radio.unlock();
    await flush();
    assert.deepEqual(requests, expected);
    assert.equal(terminal.length, calls.length - 1);
    assert.ok(
      terminal.every(
        ([, delivery, reason]) =>
          delivery === 'dropped' && reason === 'superseded_clarification',
      ),
    );
    if (calls.join() === 'again,again') assert.equal(terminal[0][0], '0');
    radio.silence();
  }
});
test('a late acknowledgement cancels an unheard say again during synthesis', async () => {
  const response = deferred<Response>();
  const { radio, ready, state, terminal } = makeRadio(async (_, options) =>
    JSON.parse(String(options.body)).radio === 'again'
      ? response.promise
      : wav(2),
  );
  await ready;
  radio.unlock();
  radio.say(
    { scenario: 'valley', id: 'a', radio: 'again' },
    () => assert.fail('stale clarification'),
    { onState: state('again') },
  );
  radio.say({ scenario: 'valley', id: 'b', radio: 'groundTaxi' });
  response.resolve(wav(1));
  await flush();
  assert.deepEqual(terminal, [
    ['again', 'dropped', 'superseded_clarification'],
  ]);
  assert.deepEqual(
    Audio.context.voices.map((source) => source.buffer.marker),
    [2],
  );
  radio.silence();
});

test('a current clearance survives one transient failure without an early terminal event', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const outcome of ['ok', 'offline', 'limited']) {
    let attempts = 0;
    const { radio, ready, state, terminal, metrics } = makeRadio(async () => {
      attempts++;
      if (outcome === 'limited') return new Response(null, { status: 429 });
      if (outcome === 'offline' || attempts === 1) throw Error('network');
      return wav();
    });
    await ready;
    radio.unlock();
    radio.say(cue('a', 'pilot'), undefined, {
      clearance: true,
      current: () => true,
      onState: state('a'),
    });
    await flush();
    assert.equal(attempts, outcome === 'limited' ? 1 : 2);
    if (outcome === 'ok') {
      assert.deepEqual(terminal, []);
      assert.ok(metrics.some(([name]) => name === 'radio_retry'));
      Audio.context.voices[0].onended();
      await flush();
      t.mock.timers.tick(120);
      assert.deepEqual(terminal, [['a', 'completed', undefined]]);
    } else {
      assert.equal(terminal.length, 1);
      assert.equal(terminal[0][1], 'unavailable');
    }
    radio.silence();
  }
});
test('a later lone say again reuses audio only for the same pilot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let requests = 0;
  const { radio, ready } = makeRadio(async () => wav(++requests));
  await ready;
  radio.unlock();
  for (const id of ['a', 'b', 'a']) {
    radio.say({ scenario: 'valley', id, radio: 'again' });
    t.mock.timers.tick(400);
    await flush();
    Audio.context.voices.at(-1).onended();
    await flush();
    t.mock.timers.tick(120);
  }
  assert.deepEqual(
    Audio.context.voices.map((v) => v.buffer.marker),
    [1, 2, 1],
  );
  radio.silence();
});
