import { encodeRoster } from '../transcription-roster.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createTowerRadio } from '../realtime.ts';

const scenario = 'sfoPacific';
const workletSource = readFileSync(
  new URL('../capture/pcm-worklet.js', import.meta.url),
  'utf8',
);
const advanceEvents = () => new Promise((resolve) => setImmediate(resolve));
const cue = { scenario, id: 'SINGAPORE 32', rwy: '28L', radio: 'crossGround' };

async function setup(
  t,
  {
    speculative = true,
    liveTranscription = true,
    api,
    upload,
    workletReady,
  }: {
    speculative?: boolean;
    liveTranscription?: boolean;
    api?: string;
    upload?: () => Response | Promise<Response>;
    workletReady?: Promise<unknown>;
  } = {},
) {
  let clock = 0;
  const savedPerformance = globalThis.performance;
  Object.defineProperty(globalThis, 'performance', {
    value: { now: () => clock },
    configurable: true,
  });
  t.after(() => {
    Object.defineProperty(globalThis, 'performance', {
      value: savedPerformance,
      configurable: true,
    });
  });
  const uploads = [],
    readbacks = [],
    transcripts = [],
    metrics = [],
    states = [],
    sockets = [],
    voice = [];
  let worklet;

  class Recorder extends EventTarget {
    state = 'inactive';
    static isTypeSupported() {
      return true;
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.dispatchEvent(
        Object.assign(new Event('dataavailable'), {
          data: new Blob(['local recording']),
        }),
      );
      this.dispatchEvent(new Event('stop'));
    }
  }
  class Socket extends EventTarget {
    url: string;
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url) {
      super();
      this.url = url.href;
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    }
    send(frame) {
      assert.equal(this.readyState, 1);
      this.sent.push(typeof frame === 'string' ? JSON.parse(frame) : frame);
    }
    receive(event) {
      this.dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify(event) }),
      );
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }
  class WorkletNode extends EventTarget {
    port: unknown;
    processor: {
      process(
        inputs: Float32Array[][],
        outputs: never[],
        parameters: { turn: Float32Array },
      ): boolean;
    };
    turn = new Float32Array(1);
    parameters = new Map([
      [
        'turn',
        {
          setValueAtTime: (value: number) => {
            this.turn[0] = value;
          },
        },
      ],
    ]);
    constructor(context, name, options) {
      super();
      assert.equal(options.channelCount, 1);
      const port = (this.port = {
        onmessage: null,
        postMessage: (data) =>
          queueMicrotask(() => processorPort.onmessage({ data })),
        close() {},
      });
      const processorPort = {
        onmessage: null as ((message: { data: unknown }) => void) | null,
        postMessage: (data) => queueMicrotask(() => port.onmessage?.({ data })),
      };
      runInNewContext(workletSource, {
        Float32Array,
        sampleRate: context.sampleRate,
        AudioWorkletProcessor: class {
          port = processorPort;
        },
        registerProcessor: (registeredName, Processor) => {
          assert.equal(registeredName, name);
          this.processor = new Processor();
        },
      });
      worklet = this;
    }
    render(channel?: Float32Array) {
      this.processor.process(channel ? [[channel]] : [], [], {
        turn: this.turn,
      });
    }
    connect() {}
    disconnect() {}
  }
  const setupEvents: string[] = [];
  class Context {
    state = 'running';
    sampleRate = 44100;
    audioWorklet = {
      addModule: async () => {
        setupEvents.push('module');
        return workletReady;
      },
    };
    async resume() {}
    async close() {
      setupEvents.push('close');
      this.state = 'closed';
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    decodeAudioData() {
      return new Promise(() => {});
    }
  }
  const track = Object.assign(new EventTarget(), {
    stopped: false,
    stop() {
      this.stopped = true;
    },
  });
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/status'))
      return Response.json({ enabled: true, liveTranscription, speculative });
    if (path.endsWith('/readback')) {
      readbacks.push({
        cue: JSON.parse(String(options.body)),
        signal: options.signal,
      });
      return new Promise((_, reject) =>
        options.signal.addEventListener(
          'abort',
          () => reject(Error('Canceled')),
          {
            once: true,
          },
        ),
      );
    }
    assert(path.endsWith('/transcribe'));
    uploads.push(options);
    assert.equal(options.headers['X-Short-Final-Scenario'], scenario);
    assert.equal(await options.body.text(), 'local recording');
    return upload?.() ?? Response.json({ text: 'Uploaded clearance' });
  });
  Object.assign(globalThis, {
    window: {
      AudioContext: Context,
      AudioWorkletNode: WorkletNode,
      MediaRecorder: Recorder,
      WebSocket: Socket,
      location: new URL('https://shortfinal.test/'),
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          setupEvents.push('permission');
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    },
  });
  const available = Promise.withResolvers();
  const radio = createTowerRadio({
    api,
    onAvailability: available.resolve,
    onMetric: (...metric) => metrics.push(metric),
    onStatus: (...status) => states.push(status),
    onVoiceSource: (...event) => voice.push(event),
    onTranscript: (text) => transcripts.push(text),
    predictReadback: () => cue,
  });
  t.after(() => radio.resetShift());
  await available.promise;
  radio.unlock();
  const beforeArm = [...setupEvents];
  await radio.arm();
  await advanceEvents();
  return {
    radio,
    setupEvents,
    beforeArm,
    sockets,
    states,
    transcripts,
    uploads,
    readbacks,
    metrics,
    voice,
    track,
    async record(samples = 4410, level = 0.5) {
      worklet?.render(new Float32Array(samples).fill(level));
      await advanceEvents();
    },
    failCapture: () => worklet.dispatchEvent(new Event('processorerror')),
    async stop(outsideLevel = 0) {
      clock += 200;
      assert(radio.stop());
      worklet?.render(new Float32Array(128).fill(outsideLevel));
      await advanceEvents();
    },
  };
}

test('unlock prepares the processor once before permission and closing the mic keeps playback alive', async (t) => {
  const mic = await setup(t);
  assert.deepEqual(mic.beforeArm, ['module']);
  assert.deepEqual(mic.setupEvents, ['module', 'permission']);
  mic.radio.disarm();
  mic.radio.unlock();
  await mic.radio.arm();
  assert.deepEqual(mic.setupEvents, ['module', 'permission', 'permission']);
});

test('PTT sends live PCM, prepares one correction-safe readback, and applies the final after release', async (t) => {
  const mic = await setup(t);
  const socket = mic.sockets[0];
  assert.equal(socket.url, 'wss://shortfinal.test/api/radio/live');
  socket.open();
  await mic.record(4410, -0.75);
  assert.deepEqual(socket.sent, []);
  assert(mic.radio.start(false, scenario));
  await mic.record();
  assert.deepEqual(socket.sent[0], { type: 'start', scenario });
  const firstPcm = socket.sent[1];
  assert.equal(firstPcm.byteLength, 1920, '40 ms at 24 kHz, 16-bit mono');
  assert.equal(new DataView(firstPcm).getInt16(0, true), 16383);
  assert.equal(socket.sent.length, 3);
  socket.receive({ type: 'partial', text: 'Singapore 32 cross 28L' });
  socket.receive({
    type: 'partial',
    text: 'Singapore 32 cross 28L contact ground',
  });
  socket.receive({ type: 'final', text: 'premature final' });
  await advanceEvents();
  assert.equal(mic.readbacks.length, 1);
  assert.deepEqual(mic.readbacks[0].cue, cue);
  assert.deepEqual(mic.transcripts, []);
  assert.deepEqual(mic.states.at(-1), ['listening']);
  await mic.stop(-0.75);
  assert.deepEqual(mic.states.at(-1), ['processing']);
  const pcm = socket.sent.slice(1, -1);
  assert.equal(
    pcm.reduce((sum, frame) => sum + frame.byteLength, 0),
    4800,
  );
  for (const frame of pcm)
    assert.ok(new Int16Array(frame).every((value) => value === 16383));
  assert.ok(
    mic.metrics.some(
      ([name, value]) => name === 'capture_live_ms' && value === 100,
    ),
  );
  assert.ok(
    mic.metrics.some(
      ([name, value]) => name === 'capture_initial_quiet_ms' && value === 0,
    ),
  );
  assert.deepEqual(socket.sent.at(-1), { type: 'commit' });
  socket.receive({
    type: 'final',
    text: 'Singapore 32 hold short 28L',
    usage: {
      transcription: 1,
      estimatedUsd: 0.001,
      unpricedAttempts: -1,
      text: 'ignored',
    },
  });
  socket.receive({ type: 'final', text: 'duplicate final' });
  assert.deepEqual(mic.transcripts, ['Singapore 32 hold short 28L']);
  assert(mic.readbacks[0].signal.aborted);
  assert.deepEqual(mic.uploads, []);
  assert(
    mic.metrics.some(
      ([name, value]) => name === 'transcription' && value === 1,
    ),
  );
  assert(
    mic.metrics.every(
      ([name]) => name !== 'text' && name !== 'unpricedAttempts',
    ),
  );
  assert.equal(socket.readyState, 3);
  assert.equal(mic.sockets.length, 2);
  mic.radio.disarm();
  assert.equal(mic.sockets[1].readyState, 3);
  assert(mic.track.stopped);
});

test(
  'a slow worklet allows the first hold to upload and the next one to stream',
  { timeout: 5000 },
  async (t) => {
    const worklet = Promise.withResolvers<void>();
    const mic = await setup(t, { workletReady: worklet.promise });
    const socket = mic.sockets[0];
    socket.open();
    assert(mic.radio.start(false, scenario));
    worklet.resolve();
    await advanceEvents();
    await mic.record();
    assert.deepEqual(socket.sent, []);
    assert.equal(mic.uploads.length, 0);
    await mic.stop();
    assert.equal(mic.uploads.length, 1);
    assert.deepEqual(mic.transcripts, ['Uploaded clearance']);

    assert(mic.radio.start(false, scenario));
    await mic.record();
    await mic.stop();
    assert.equal(socket.sent.at(-1).type, 'commit');
    socket.receive({ type: 'final', text: 'Live clearance' });
    assert.deepEqual(mic.transcripts, ['Uploaded clearance', 'Live clearance']);
    assert.equal(mic.uploads.length, 1);
  },
);

test('a possible split niner gets one recording check without guessing the flight number', async (t) => {
  const final = 'United niner zero one cross runway 01L';
  const alternate = 'United nineer zero one cross runway 01L';
  const repeated = 'United nine niner zero one cross runway 01L';
  const answers = [final, repeated];
  const mic = await setup(t, {
    upload: () => Response.json({ text: answers.shift() }),
  });
  for (const text of [
    final,
    alternate,
    repeated,
    repeated.replace('niner', 'nineer'),
  ]) {
    assert(mic.radio.start(false, scenario));
    const socket = mic.sockets.at(-1);
    socket.open();
    await mic.record();
    await mic.stop();
    socket.receive({ type: 'final', text });
    await advanceEvents();
  }
  assert.equal(mic.uploads.length, 2);
  assert.deepEqual(mic.transcripts, [final, alternate, final, repeated]);
});

test('a blank live transcript gets one upload only if the held audio contained a signal', async (t) => {
  const mic = await setup(t);
  for (const [level, uploadCount] of [
    [0, 0],
    [0.5, 1],
  ]) {
    assert(mic.radio.start(false, scenario));
    const socket = mic.sockets.at(-1);
    socket.open();
    await mic.record(4410, level);
    await mic.stop();
    socket.receive({ type: 'final', text: '' });
    socket.receive({ type: 'final', text: '' });
    await advanceEvents();
    assert.equal(mic.uploads.length, uploadCount);
  }
  assert.deepEqual(mic.transcripts, ['Uploaded clearance']);
  assert.ok(mic.metrics.some(([name]) => name === 'capture_live_quiet'));
});

test('disarming during a niner recheck cancels the recording and ignores a late result', async (t) => {
  const pending = Promise.withResolvers<Response>();
  const mic = await setup(t, { upload: () => pending.promise });
  const socket = mic.sockets[0];
  socket.open();
  assert(mic.radio.start(false, scenario));
  await mic.record();
  await mic.stop();
  socket.receive({ type: 'final', text: 'United 9 niner zero one cross 01L' });
  await advanceEvents();
  assert.equal(mic.uploads.length, 1);
  mic.radio.disarm();
  assert(mic.uploads[0].signal.aborted);
  pending.resolve(Response.json({ text: 'United 901 cross 01L' }));
  await advanceEvents();
  assert.deepEqual(mic.transcripts, []);
});

test('failure after commit uploads once, discards the pending readback, and ignores old socket events', async (t) => {
  const mic = await setup(t, {
    upload: () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'data: {"type":"transcript.text.delta","delta":"different"}\n\n' +
                  'data: {"type":"transcript.text.done","text":"Uploaded clearance"}\n\n',
              ),
            );
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  });
  const socket = mic.sockets[0];
  const ids = ['SINGAPORE 32'];
  const roster = encodeRoster(ids);
  assert(mic.radio.start(false, scenario, ids));
  ids.push('UNITED 234');
  await mic.record();
  assert.deepEqual(socket.sent, []);
  await mic.stop();
  socket.open();
  assert.deepEqual(socket.sent[0], { type: 'start', scenario, roster });
  assert.deepEqual(socket.sent.at(-1), { type: 'commit' });
  socket.receive({ type: 'partial', text: 'Singapore 32 cross 28L' });
  await advanceEvents();
  socket.receive({ type: 'error', code: 'provider_timeout' });
  socket.close();
  socket.receive({ type: 'final', text: 'Stale clearance' });
  await advanceEvents();
  assert.equal(mic.uploads.length, 1);
  assert.equal(mic.uploads[0].headers['X-Short-Final-Roster'], roster);
  assert.deepEqual(mic.transcripts, ['Uploaded clearance']);
  assert.equal(
    mic.readbacks.length,
    1,
    'fallback cannot speculate a second time',
  );
  assert(mic.readbacks[0].signal.aborted);
});

test('capture failure falls back on release and budget denial during PTT blocks upload', async (t) => {
  const mic = await setup(t);
  mic.sockets[0].open();
  assert(mic.radio.start(false, scenario));
  mic.failCapture();
  assert.deepEqual(mic.uploads, []);
  await mic.stop();
  assert.equal(mic.uploads.length, 1);
  assert.deepEqual(mic.transcripts, ['Uploaded clearance']);
  mic.radio.disarm();
  await mic.radio.arm();
  await advanceEvents();
  const socket = mic.sockets[1];
  socket.open();
  assert(mic.radio.start(false, scenario));
  socket.receive({ type: 'error', code: 'radio_budget_exhausted' });
  assert.equal(mic.radio.supported, false);
  assert.equal(mic.radio.stop(), false);
  assert.equal(mic.uploads.length, 1);
  assert.deepEqual(mic.voice, [['unavailable', 'radio_budget_exhausted']]);
  assert.deepEqual(mic.states.at(-1), ['error', 'Radio budget exhausted.']);
});

test('reset cancels pending audio and prerecorded checks continue to upload', async (t) => {
  const mic = await setup(t, { speculative: false });
  const socket = mic.sockets[0];
  socket.open();
  assert(mic.radio.start(false, scenario));
  await mic.record();
  await mic.stop();
  mic.radio.resetShift();
  socket.receive({ type: 'final', text: 'Stale clearance' });
  assert.equal(socket.readyState, 3);
  assert.deepEqual(mic.transcripts, []);
  assert.deepEqual(mic.readbacks, []);

  await mic.radio.arm();
  const idleSocket = mic.sockets[1];
  idleSocket.open();
  assert(
    mic.radio.checkRecording(
      new Blob(['local recording'], { type: 'audio/webm' }),
      scenario,
    ),
  );
  await advanceEvents();
  assert.deepEqual(idleSocket.sent, []);
  assert.equal(mic.uploads.length, 1);
  assert.deepEqual(mic.transcripts, ['Uploaded clearance']);
});

test('live sockets stay same-origin and the recorder handles the transmission', async (t) => {
  const mic = await setup(t, { api: 'https://another.test/api/radio' });
  assert(mic.radio.start(false, scenario));
  await mic.stop();
  assert.deepEqual(mic.sockets, []);
  assert.equal(mic.uploads.length, 1);
});

test('an expired warm socket reopens on demand and an empty PCM capture falls back', async (t) => {
  const mic = await setup(t);
  const idleSocket = mic.sockets[0];
  idleSocket.open();
  idleSocket.close();
  assert.deepEqual(idleSocket.sent, []);
  assert(mic.radio.start(false, scenario));
  const socket = mic.sockets[1];
  socket.open();
  await mic.record(0);
  await mic.stop();
  assert.deepEqual(socket.sent, [{ type: 'start', scenario }]);
  assert.equal(socket.readyState, 3);
  assert.equal(mic.uploads.length, 1);
  assert.deepEqual(mic.transcripts, ['Uploaded clearance']);
});

test('a busy live route ends the turn without retrying through upload', async (t) => {
  const mic = await setup(t);
  const socket = mic.sockets[0];
  socket.open();
  assert(mic.radio.start(false, scenario));
  await mic.record();
  await mic.stop();
  socket.receive({ type: 'error', code: 'radio_busy' });
  await advanceEvents();
  assert.equal(mic.uploads.length, 0);
  assert(mic.radio.supported);
  assert.deepEqual(mic.states.at(-1), [
    'error',
    'OpenAI could not transcribe this call (radio_busy).',
  ]);
});
