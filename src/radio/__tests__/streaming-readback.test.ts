import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRadioPlayback } from '../playback/audio.ts';
import { pilotRadioTempo } from '../playback/radio-tempo.ts';
import { createRadioQueue } from '../scheduling/queue.ts';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const sampleRate = 24000;
const blockFrames = 3840;
const blockBytes = blockFrames * 2;

function waveform(blocks: number) {
  const bytes = new Uint8Array(blocks * blockBytes);
  const samples = new DataView(bytes.buffer);
  for (let i = 0; i < bytes.length / 2; i++)
    samples.setInt16(
      i * 2,
      Math.sin((2 * Math.PI * 600 * i) / sampleRate) * 16384,
      true,
    );
  return bytes;
}

const param = () => ({
  value: 0,
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
  cancelScheduledValues() {},
});

class Audio {
  static context: Audio;
  state = 'running';
  sampleRate = sampleRate;
  currentTime = 0;
  heard = 0;
  destination = {};
  started = [];

  constructor() {
    Audio.context = this;
  }

  getOutputTimestamp() {
    return { contextTime: this.heard };
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    const samples = new Float32Array(length);
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => samples,
    };
  }

  decodeAudioData() {
    assert.fail('PCM playback must not decode an incomplete WAV');
  }

  createBufferSource() {
    const context = this;
    return {
      ...this.node(),
      start(at: number, offset?: number, duration?: number) {
        context.started.push({ at, duration, node: this });
      },
      stop() {
        this.stopped = true;
        this.onended?.();
      },
    };
  }

  node() {
    return {
      connect(output: object) {
        this.output = output;
        return output;
      },
      disconnect() {},
      gain: param(),
      frequency: param(),
      Q: param(),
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

  voices() {
    return this.started.filter(
      ({ node, duration }) => !node.loop && duration === undefined,
    );
  }
}

function setup(sizes: string[]) {
  Object.assign(globalThis, { window: { AudioContext: Audio } });
  const requests = [];
  Object.assign(globalThis, {
    fetch: async (path: string, options: RequestInit) => {
      assert(path.endsWith('/readback'));
      assert.equal(
        new Headers(options.headers).get('Accept'),
        'audio/pcm, audio/wav',
      );
      let stream: ReadableStreamDefaultController<Uint8Array>;
      let canceled = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
        },
        cancel() {
          canceled = true;
        },
      });
      const request = {
        id: JSON.parse(String(options.body)).id,
        signal: options.signal,
        send: (bytes: Uint8Array) => stream.enqueue(bytes),
        close: () => stream.close(),
        error: () => stream.error(new Error('body connection failed')),
        get canceled() {
          return canceled;
        },
      };
      const size = sizes[requests.length];
      assert(size, 'Unexpected provider request');
      requests.push(request);
      return new Response(body, {
        headers: {
          'Content-Type': 'audio/pcm; rate=24000',
          'X-PCM-Bytes': size,
        },
      });
    },
  });

  const terminals = [];
  const captions = [];
  const metrics = [];
  const voiceSource = [];
  const playback = createRadioPlayback({
    needsAudio: () => queue.needsAudio(),
    onReady: () => queue.playNext(),
  });
  let capturing = false;
  const queue = createRadioQueue({
    api: '/radio',
    playback,
    enabled: () => true,
    capturing: () => capturing,
    unavailable: () => undefined,
    exhaustBudget: () => assert.fail('Unexpected budget exhaustion'),
    onMetric: (...args) => metrics.push(args),
    onVoiceSource: (...args) => voiceSource.push(args),
  });
  playback.unlock();

  const cue = (id: string, station = 'pilot') => ({
    scenario: 'practice',
    id,
    station,
    action: 'land',
  });
  const say = (id: string, station?: string) =>
    queue.say(cue(id, station), (audible) => captions.push([id, audible]), {
      onState(state, reason) {
        if (state !== 'generating') terminals.push([id, state, reason]);
      },
    });
  const final = (id: string) => {
    capturing = false;
    queue.finishTranscript(
      { releasedAt: 0, uploadAt: 0, firstTextAt: 0, finalAt: 0 },
      () => say(id),
    );
  };
  return {
    cue,
    say,
    final,
    queue,
    requests,
    terminals,
    captions,
    metrics,
    voiceSource,
    context: Audio.context,
    capture: () => (capturing = true),
    release: () => {
      capturing = false;
      queue.playNext();
    },
  };
}

test('schedules verified PCM ahead of EOF, re-buffers gaps, and retains queue order through the release sound', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const bytes = waveform(5);
  const smallReply = waveform(1);
  const { context, say, requests, queue, captions, terminals } = setup([
    String(bytes.length),
    String(smallReply.length),
  ]);
  const advance = (render: number, heard = render) => {
    context.currentTime = render;
    context.heard = heard;
    t.mock.timers.tick(160);
  };
  say('PILOT');
  say('TOWER', 'tower');
  requests[1].send(smallReply);
  requests[1].close();
  requests[0].send(bytes.subarray(0, 2 * blockBytes - 1));
  await flush();
  assert.deepEqual(
    context.started,
    [],
    'a faster second call cannot leapfrog the first',
  );

  requests[0].send(bytes.subarray(2 * blockBytes - 1, 2 * blockBytes + 1));
  await flush();
  const [first, second] = context.voices();
  assert.equal(
    context.voices().length,
    2,
    'voice has started scheduling while the response is still open',
  );
  assert.equal(context.started.filter(({ node }) => node.loop).length, 1);
  assert.equal(first.node.output.type, 'highpass');
  assert.equal(
    first.node.output,
    second.node.output,
    'chunks share the pilot receiver',
  );
  assert.equal(second.at, first.at + first.node.buffer.duration);
  assert.equal(
    first.node.buffer.length,
    Math.round(blockFrames / pilotRadioTempo('PILOT')),
  );
  assert(first.node.buffer.getChannelData(0).some((v: number) => v > 0.48));
  assert(first.node.buffer.getChannelData(0).some((v: number) => v < -0.48));

  advance(first.at + 0.03, first.at - 0.01);
  assert.deepEqual(captions, []);
  advance(first.at + 0.04);
  assert.deepEqual(captions, [['PILOT', true]]);
  advance(second.at + second.node.buffer.duration + 0.05);
  assert.deepEqual(captions, [
    ['PILOT', true],
    ['PILOT', false],
  ]);
  assert.deepEqual(terminals, []);

  requests[0].send(bytes.subarray(2 * blockBytes + 1, 3 * blockBytes));
  await flush();
  assert.equal(
    context.voices().length,
    2,
    'an underrun needs a fresh jitter buffer',
  );
  requests[0].send(bytes.subarray(3 * blockBytes));
  await flush();
  assert.equal(context.voices().length, 5);
  const third = context.voices()[2];
  assert(third.at > context.currentTime);
  advance(third.at + 0.025);
  assert.deepEqual(captions.at(-1), ['PILOT', true]);
  const last = context.voices()[4];
  advance(last.at + last.node.buffer.duration + 0.01);
  assert.deepEqual(
    terminals,
    [],
    'all advertised bytes are insufficient until clean EOF',
  );
  assert.equal(
    queue.hasCache('practice'),
    true,
    'the completed tower answer may be cached',
  );
  requests[0].close();
  await flush();
  advance(context.currentTime + 0.04);
  await flush();
  assert.deepEqual(terminals, [['PILOT', 'completed', undefined]]);
  assert.equal(
    context.started.filter(({ duration }) => duration === 0.081).length,
    1,
  );
  assert.equal(
    context.voices().length,
    5,
    'the next call waits for the VHF tail',
  );
  advance(context.currentTime + 0.12);
  assert.equal(context.voices().length, 6);
  assert.equal(context.voices().at(-1).node.output, context.destination);
  queue.silence();

  say('PILOT');
  assert.equal(
    requests.length,
    2,
    'a completed PCM readback is reused from memory',
  );
  assert.equal(context.voices().length, 11);
  queue.silence();
});

test('clicked Tower and Ground calls play faster at their original level', async (t) => {
  for (const station of ['tower', 'ground']) {
    const bytes = waveform(2);
    const { context, say, requests, queue } = setup([String(bytes.length)]);
    t.after(() => queue.silence());
    say('SIA32', station);
    requests[0].send(bytes);
    requests[0].close();
    await flush();
    const voices = context.voices();
    assert.equal(voices.length, 2);
    for (const { node } of voices) {
      assert.equal(node.buffer.length, Math.round(blockFrames / 1.4));
      assert.equal(node.output, context.destination);
    }
  }
});

test('a partial transcript can buffer PCM, and only its exact final match can play it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const bytes = waveform(4);
  const { context, cue, requests, queue, capture, final, metrics, say } = setup(
    [
      String(bytes.length),
      String(bytes.length),
      String(bytes.length),
      String(bytes.length),
    ],
  );

  capture();
  assert(queue.predict(cue('MISMATCH'), true));
  requests[0].send(bytes.subarray(0, 2 * blockBytes));
  say('MISMATCH');
  await flush();
  assert.deepEqual(context.voices(), []);
  final('ACTUAL');
  await flush();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests[0].canceled, true);
  assert.deepEqual(context.voices(), []);
  assert.deepEqual(
    requests.map(({ id }) => id),
    ['MISMATCH', 'MISMATCH', 'ACTUAL'],
    'a queued call matching the partial must obtain fresh audio after a revised final',
  );
  queue.silence();

  capture();
  assert(queue.predict(cue('MATCH'), true));
  requests[3].send(bytes.subarray(0, 2 * blockBytes));
  await flush();
  assert.deepEqual(context.voices(), []);
  final('MATCH');
  assert.equal(requests.length, 4);
  assert.equal(
    context.voices().length,
    2,
    'the matching call immediately plays the held PCM',
  );
  assert(metrics.some(([name]) => name === 'prediction_used'));
  assert.equal(requests[3].signal.aborted, false);
  queue.silence('muted');
  await flush();
  assert.equal(requests[3].signal.aborted, true);
  assert.equal(requests[3].canceled, true);
  assert(context.started.every(({ node }) => node.stopped));
  assert.equal(queue.hasCache('practice'), false);
});

test('short, oversized, malformed and broken streams never enter the readback cache', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const bytes = waveform(4);
  const size = String(bytes.length);
  const { context, say, requests, queue, captions, terminals, voiceSource } =
    setup([size, size, '719958', size, size]);

  say('TRUNCATED');
  requests[0].send(bytes.subarray(0, 2 * blockBytes));
  await flush();
  assert.equal(context.voices().length, 2);
  context.heard = context.currentTime = 0.1;
  t.mock.timers.tick(100);
  assert.deepEqual(captions, [['TRUNCATED', true]]);
  requests[0].close();
  await flush();
  assert.deepEqual(captions.at(-1), ['TRUNCATED', false]);
  assert.deepEqual(terminals.at(-1), [
    'TRUNCATED',
    'interrupted',
    'playback_failed',
  ]);
  assert(context.started.every(({ node }) => node.stopped));
  assert.equal(queue.hasCache('practice'), false);

  say('TRUNCATED');
  assert.equal(requests.length, 2, 'a truncated response is requested again');
  requests[1].send(new Uint8Array(bytes.length + 2));
  await flush();
  assert.equal(requests[1].canceled, true);
  assert.deepEqual(terminals.at(-1), [
    'TRUNCATED',
    'unavailable',
    'playback_failed',
  ]);
  say('INVALID LENGTH');
  await flush();
  assert.equal(requests[2].canceled, true);
  assert.deepEqual(terminals.at(-1), [
    'INVALID LENGTH',
    'unavailable',
    'playback_failed',
  ]);

  say('BROKEN');
  requests[3].error();
  await flush();
  assert.deepEqual(terminals.at(-1), [
    'BROKEN',
    'unavailable',
    'provider_connection_failed',
  ]);
  assert.deepEqual(voiceSource.at(-1), [
    'unavailable',
    'provider_connection_failed',
  ]);

  say('STALLED');
  requests[4].send(bytes.subarray(0, 2 * blockBytes));
  await flush();
  t.mock.timers.tick(9500);
  await flush();
  assert.equal(requests[4].signal.aborted, true);
  assert.equal(requests[4].canceled, true);
  assert.deepEqual(terminals.at(-1), [
    'STALLED',
    'unavailable',
    'provider_timeout',
  ]);
  assert.equal(queue.hasCache('practice'), false);
  queue.silence();
});

test('pilot pauses spanning silent and low-noise PCM blocks do not play as dead air', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const word = waveform(1);
  const bytes = new Uint8Array(6 * blockBytes);
  bytes.set(word);
  bytes.set(word, 4 * blockBytes);
  // Quiet background with isolated peaks above the old silence threshold.
  const samples = new Int16Array(bytes.buffer);
  for (let i = 2 * blockFrames; i < 3 * blockFrames; i += 240) samples[i] = 220;
  const { context, say, requests, queue } = setup([String(bytes.length)]);
  say('PILOT');
  const request = requests[0];
  request.send(bytes.subarray(0, blockBytes * 2 + 13));
  await flush();
  assert.equal(context.voices().length, 1, 'the first word plays before EOF');
  request.send(bytes.subarray(blockBytes * 2 + 13));
  request.close();
  await flush();
  const voices = context.voices();
  assert.equal(voices.length, 2, 'only the two spoken blocks are scheduled');
  assert.equal(voices[1].at, voices[0].at + voices[0].node.buffer.duration);
  assert.deepEqual(
    voices[1].node.buffer.getChannelData(0),
    voices[0].node.buffer.getChannelData(0),
  );
  queue.silence();
});

const southwest = {
  id: 'SFO-46156390',
  scenario: 'sfoSchedule@810+30',
  radio: 'departureCheckIn',
  rwy: '01R',
};

test('12:29 Southwest check-in stepped on before the first word restarts from the first PCM sample after the new reply', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const data = waveform(4);
  const size = String(data.length);
  const { queue, requests, context, metrics, capture, final } = setup([
    size,
    size,
  ]);
  const states = [],
    captions = [];
  queue.say(southwest, (heard) => captions.push(heard), {
    priority: 'routine',
    current: () => true,
    onState: (state) => states.push(state),
  });
  requests[0].send(data.subarray(0, blockBytes * 2));
  await flush();
  const first = context.voices()[0];
  assert.ok(first);
  capture();
  queue.takeFrequency();
  assert.equal(first.node.stopped, true);
  assert.deepEqual(captions, []);
  assert.deepEqual(states, ['generating']);
  requests[0].send(data.subarray(blockBytes * 2));
  requests[0].close();
  await flush();
  assert.equal(requests[0].signal.aborted, false);
  queue.setSpeed(8);
  t.mock.timers.tick(5000);
  final('United');
  assert.equal(requests[1].id, 'United');
  requests[1].send(data);
  requests[1].close();
  await flush();
  assert.equal(context.voices().length, 6);
  context.currentTime = context.heard = 1;
  t.mock.timers.tick(100);
  await flush();
  t.mock.timers.tick(200);
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(context.voices().length, 10);
  assert.deepEqual(
    context.voices()[6].node.buffer.getChannelData(0),
    first.node.buffer.getChannelData(0),
  );
  context.currentTime = context.heard = 1.15;
  t.mock.timers.tick(160);
  context.currentTime = context.heard = 2;
  t.mock.timers.tick(160);
  await flush();
  assert.deepEqual(captions, [true, false]);
  assert.deepEqual(states, ['generating', 'completed']);
  assert.equal(metrics.filter(([k]) => k === 'radio_overlap').length, 1);
  assert.equal(metrics.filter(([k]) => k === 'radio_retry').length, 1);
  queue.silence();
});

test('a call still buffering waits for PTT without a false collision, and a different frequency never cuts off the pilot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const data = waveform(3);
  const { queue, requests, context, metrics, capture, release } = setup([
    String(data.length),
  ]);
  queue.say(southwest, undefined, { onFrequency: () => false });
  capture();
  queue.takeFrequency();
  requests[0].send(data);
  requests[0].close();
  await flush();
  assert.equal(context.voices().length, 0);
  release();
  t.mock.timers.tick(600);
  assert.equal(context.voices().length, 3);
  capture();
  queue.takeFrequency();
  assert.ok(context.voices().every(({ node }) => !node.stopped));
  assert.ok(!metrics.some(([k]) => k === 'radio_overlap'));
  queue.silence();
});

test('an answered or stale check-in and a superseded clearance do not retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  for (const mode of ['answered', 'stale', 'revised']) {
    const data = waveform(3);
    const { queue, requests, context, metrics, capture, release } = setup([
      String(data.length),
      String(data.length),
    ]);
    const states = [];
    let current = true;
    queue.say(
      mode === 'revised' ? { ...southwest, radio: 'lineup' } : southwest,
      undefined,
      {
        current: () => current,
        onState: (state, reason) => states.push([state, reason]),
      },
    );
    requests[0].send(data);
    requests[0].close();
    await flush();
    capture();
    queue.takeFrequency();
    if (mode === 'answered') queue.say({ ...southwest, radio: 'takeoff' });
    else current = false;
    release();
    t.mock.timers.tick(1000);
    assert.deepEqual(states.at(-1), [
      'dropped',
      mode === 'answered' ? 'answered' : 'stale_report',
    ]);
    assert.equal(context.voices().length, 3);
    assert.ok(!metrics.some(([k]) => k === 'radio_retry'));
    queue.silence();
  }
});

test('repeated overlaps have a bounded retry budget and settle once without resynthesis', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const data = waveform(3);
  const { queue, requests, metrics, capture, release } = setup([
    String(data.length),
  ]);
  const states = [];
  queue.say(southwest, undefined, { onState: (state) => states.push(state) });
  requests[0].send(data);
  requests[0].close();
  await flush();
  for (let i = 0; i < 3; i++) {
    capture();
    queue.takeFrequency();
    release();
    t.mock.timers.tick(600);
    await flush();
  }
  assert.deepEqual(states, ['generating', 'interrupted']);
  assert.equal(requests.length, 1);
  assert.equal(metrics.filter(([k]) => k === 'radio_retry').length, 2);
  assert.equal(queue.pending(), false);
  queue.silence();
});

test('keying across the recovery deadline cannot bring a stepped-on check-in back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const data = waveform(3);
  const { queue, requests, metrics, capture, release } = setup([
    String(data.length),
  ]);
  const states = [];
  queue.say(southwest, undefined, {
    priority: 'routine',
    current: () => true,
    onState: (state, reason) => states.push([state, reason]),
  });
  requests[0].send(data);
  requests[0].close();
  await flush();
  capture();
  queue.takeFrequency();
  t.mock.timers.tick(16_000);
  release();
  t.mock.timers.tick(100);
  capture();
  queue.takeFrequency();
  t.mock.timers.tick(14_000);
  release();
  assert.deepEqual(states, [
    ['generating', undefined],
    ['expired', 'queue_timeout'],
  ]);
  assert.equal(requests.length, 1);
  assert.ok(!metrics.some(([metric]) => metric === 'radio_retry'));
  queue.silence();
});
