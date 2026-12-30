import assert from 'node:assert/strict';
import { createTowerRadio } from '../realtime.ts';
let recorderStarts = 0,
  captureOpts;
class Recorder extends EventTarget {
  state = 'inactive';
  static isTypeSupported(x) {
    return x.startsWith('audio/webm');
  }
  start() {
    recorderStarts++;
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.dispatchEvent(
      Object.assign(new Event('dataavailable'), {
        data: new Blob(['test recording']),
      }),
    );
    this.dispatchEvent(new Event('stop'));
  }
}
let track,
  transcripts = [],
  requests = [],
  states = [],
  turns = [],
  reply;
Object.assign(globalThis, {
  window: {
    MediaRecorder: Recorder,
    RTCPeerConnection: class {
      constructor() {
        throw Error('no WebRTC handshake');
      }
    },
  },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      async getUserMedia(opts) {
        captureOpts = opts;
        track = Object.assign(new EventTarget(), {
          enabled: true,
          stop() {
            this.stopped = true;
          },
        });
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      },
    },
  },
});
Object.assign(globalThis, {
  fetch: async (path, opts) => {
    if (path.endsWith('/status')) return Response.json({ enabled: true });
    assert.equal(path, './api/radio/transcribe');
    assert.equal(
      new Headers(opts.headers).get('X-Short-Final-Scenario'),
      'sfoPacific',
    );
    requests.push(opts);
    assert.equal(await opts.body.text(), 'test recording');
    return new Promise(
      (resolve) =>
        (reply = (text = 'United 2083, runway 27, cleared for takeoff.') =>
          resolve(Response.json({ text }))),
    );
  },
});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let available;
const ready = new Promise((resolve) => (available = resolve));
const radio = createTowerRadio({
  onStatus: (s) => states.push(s),
  onAvailability: available,
  onTranscript: (t) => transcripts.push(t),
  onTranscription: (turn) => turns.push(turn),
});
await ready;
await radio.arm();
assert(radio.armed);
assert(track.enabled);
assert(captureOpts.audio.autoGainControl);
assert.equal(recorderStarts, 0);
assert.equal(requests.length, 0);
const interruptions = [];
radio.say(
  { scenario: 'sfoPacific', id: 'UNITED 2083', radio: 'takeoff' },
  undefined,
  {
    onState: (...state) => interruptions.push(state),
  },
);
async function transmit() {
  assert(radio.start(false, 'sfoPacific'));
  await delay(10);
  assert.equal(states.at(-1), 'listening');
  await delay(170);
  assert(radio.stop());
  assert(track.enabled);
  assert(!track.stopped);
  await delay(10);
  assert.equal(states.at(-1), 'processing');
}
await transmit();
assert.deepEqual(interruptions, [
  ['generating'],
  ['interrupted', 'push_to_talk'],
]);
assert.equal(requests.length, 1);
assert.equal(recorderStarts, 1);
reply();
await delay(10);
assert.equal(transcripts.length, 1);
assert.equal(turns.at(-1).state, 'final');
assert.equal(turns.at(-1).transport, 'upload');
assert(turns.at(-1).timing.finalAt >= turns.at(-1).timing.releasedAt);
await transmit();
assert.equal(requests.length, 2);
radio.abort();
assert(requests[1].signal.aborted);
assert.equal(turns.at(-1).reason, 'capture_cancelled');
reply();
await delay(10);
assert.equal(transcripts.length, 1);
await transmit();
reply('   ');
await delay(10);
assert.equal(turns.at(-1).reason, 'empty_transcription');
assert.equal(turns.at(-1).partial, false);
assert.equal(radio.busy(), false);
assert.equal(transcripts.length, 1);
radio.disarm();
assert(track.stopped);
console.log(
  'PASS: PTT uploads once on release, no WebRTC wait, stops the mic, and ignores late results after cancel.',
);

// The partial can begin generation while the final transcript is still in flight.
// A changed final clearance discards the speculative cue, even if it was valid.
Object.assign(window, {
  AudioContext: class {
    state = 'running';
    decodes = 0;
    decodeAudioData() {
      this.decodes = (this.decodes ?? 0) + 1;
      return new Promise(() => {});
    }
  },
});
const exact = {
  scenario: 'sfoPacific',
  id: 'SINGAPORE 32',
  rwy: '28L',
  radio: 'crossGround',
};
const different = { ...exact, radio: 'cross' };
const sent = [],
  applied = [];
let streamController;
const enc = new TextEncoder();
const frame = (type, fields) =>
  enc.encode('data: ' + JSON.stringify({ type, ...fields }) + '\r\n\r\n');
Object.assign(globalThis, {
  fetch: async (path, opts) => {
    if (path.endsWith('/status'))
      return Response.json({ enabled: true, speculative: true });
    if (path.endsWith('/transcribe')) {
      assert.match(opts.headers.Accept, /text\/event-stream/);
      return new Response(
        new ReadableStream({
          start(ctrl) {
            streamController = ctrl;
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    assert(path.endsWith('/readback'));
    const cue = JSON.parse(opts.body);
    sent.push({ cue, signal: opts.signal });
    if (sent.length === 2)
      return new Promise((_, reject) =>
        opts.signal.addEventListener('abort', () => reject(Error('Canceled')), {
          once: true,
        }),
      );
    return new Response(new Uint8Array(46));
  },
});
let speedReady;
const speedReadyPromise = new Promise((resolve) => (speedReady = resolve));
const fast = createTowerRadio({
  onStatus() {},
  onAvailability: speedReady,
  predictReadback: (t) => (t.endsWith(' ground') ? exact : null),
  onTranscript(t) {
    applied.push(t);
    fast.say(t.endsWith(' ground') ? exact : different);
  },
});
await speedReadyPromise;
fast.unlock();
await fast.arm();
async function beginFast() {
  assert(fast.start(false, 'sfoPacific'));
  await delay(166);
  assert(fast.stop());
  await delay(5);
  const partial = frame('transcript.text.delta', {
    delta: 'Singapore 32 cross 28L contact ground',
  });
  streamController.enqueue(partial.slice(0, 13));
  await delay(5);
  streamController.enqueue(partial.slice(13));
  await delay(5);
}
await beginFast();
assert.equal(sent.length, 1);
assert.deepEqual(sent[0].cue, exact);
assert.deepEqual(applied, []);
streamController.enqueue(
  frame('transcript.text.done', {
    text: 'Singapore 32 cross 28L contact ground',
  }),
);
await delay(5);
assert.equal(sent.length, 1);
assert.equal(applied.length, 1);
assert(!sent[0].signal.aborted);
fast.silence();
// A new instance avoids a cache hit so we can observe cancellation directly.
let changeReady;
const changeReadyPromise = new Promise((resolve) => (changeReady = resolve));
const change = createTowerRadio({
  onStatus() {},
  onAvailability: changeReady,
  predictReadback: () => exact,
  onTranscript(t) {
    applied.push(t);
    change.say(different);
  },
});
await changeReadyPromise;
change.unlock();
await change.arm();
assert(change.start(false, 'sfoPacific'));
await delay(166);
assert(change.stop());
await delay(5);
streamController.enqueue(
  frame('transcript.text.delta', {
    delta: 'Singapore 32 cross 28L contact ground',
  }),
);
await delay(5);
assert.equal(sent.length, 2);
assert.equal(applied.length, 1);
streamController.enqueue(
  frame('transcript.text.done', { text: 'Singapore 32 cross 28L' }),
);
await delay(5);
assert.equal(applied.at(-1), 'Singapore 32 cross 28L');
assert(sent[1].signal.aborted);
fast.disarm();
change.disarm();
change.silence();
console.log(
  'PASS: split OpenAI deltas start speculative audio before final; a revised final cancels the speculative audio.',
);

function setupPrediction(speculative, respond) {
  const metrics = [],
    events = [];
  let available,
    predicts = 0;
  const ready = new Promise((resolve) => (available = resolve));
  const original = globalThis.fetch;
  Object.assign(globalThis, {
    fetch: async (path, opts) => {
      if (path.endsWith('/status'))
        return Response.json({ enabled: true, speculative });
      if (path.endsWith('/readback')) return respond(opts);
      return new Response(
        new ReadableStream({ start: (ctrl) => (streamController = ctrl) }),
        {
          headers: {
            'content-type': 'text/event-stream',
            'X-Radio-Usage': '{"transcription":1,"unpricedAttempts":1}',
          },
        },
      );
    },
  });
  const radio = createTowerRadio({
    api: './api/radio',
    onAvailability: available,
    onStatus() {},
    onVoiceSource: (...state) => events.push(state),
    onMetric: (...metric) => metrics.push(metric),
    onTranscript: (text) => events.push(['transcript', text]),
    predictReadback: () => {
      predicts++;
      return exact;
    },
  });
  return {
    radio,
    metrics,
    events,
    ready,
    predicts: () => predicts,
    restore: () => (globalThis.fetch = original),
  };
}
async function partialTransmission(radio) {
  assert(
    radio.checkRecording(
      new Blob(['clip'], { type: 'audio/webm' }),
      'sfoPacific',
      {
        cold: false,
      },
    ),
  );
  await delay(5);
  streamController.enqueue(
    frame('transcript.text.delta', {
      delta: 'Singapore 32 cross 28L contact ground',
    }),
  );
  await delay(5);
}
let cacheRequests = 0;
const cached = setupPrediction(undefined, () => {
  cacheRequests++;
  return new Response(new Uint8Array(46));
});
await cached.ready;
cached.radio.unlock();
await partialTransmission(cached.radio);
assert.equal(cacheRequests, 0);
assert.equal(
  cached.predicts(),
  0,
  'cold cache-only prediction avoids previewing',
);
streamController.enqueue(
  frame('transcript.text.done', {
    text: 'final',
    radioUsage: { estimatedUsd: 0.01, micSeconds: 1.25 },
  }),
);
await delay(5);
assert.deepEqual(cached.metrics, [
  ['radio_request'],
  ['radio_response'],
  ['transcription', 1],
  ['estimatedUsd', 0.01],
  ['micSeconds', 1.25],
]);
cached.radio.say(exact);
await delay(5);
assert.equal(cacheRequests, 1);
cached.radio.silence();
await partialTransmission(cached.radio);
assert.equal(cacheRequests, 1, 'warm predictions prepare only cached audio');
assert.equal(cached.predicts(), 1);
assert(cached.metrics.some(([name]) => name === 'prediction_attempt'));
assert(cached.metrics.some(([name]) => name === 'readback_cache_hit'));
cached.radio.resetShift();
cached.restore();

const exhausted = setupPrediction(true, () =>
  Response.json({ code: 'radio_budget_exhausted' }, { status: 429 }),
);
await exhausted.ready;
exhausted.radio.unlock();
await partialTransmission(exhausted.radio);
assert.equal(exhausted.radio.supported, false);
assert.deepEqual(exhausted.events, []);
streamController.enqueue(
  frame('transcript.text.done', { text: 'clear to land' }),
);
await delay(5);
assert.deepEqual(exhausted.events, [
  ['transcript', 'clear to land'],
  ['unavailable', 'radio_budget_exhausted'],
]);
assert(exhausted.metrics.some(([name]) => name === 'prediction_paid'));
assert(exhausted.metrics.some(([name]) => name === 'prediction_discarded'));
exhausted.radio.resetShift();
assert(exhausted.radio.supported);
exhausted.restore();
