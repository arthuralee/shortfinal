import assert from 'node:assert/strict';
import { createTowerRadio } from '../realtime.ts';
const nodes = [],
  starts = [],
  synth = [];
const param = () => ({
  value: 0,
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
});
class Audio {
  state = 'running';
  currentTime = 7;
  sampleRate = 48000;
  destination = {};
  constructor() {
    nodes.push(this);
  }
  createBuffer(_, length, sampleRate) {
    return { sampleRate, getChannelData: () => new Float32Array(length) };
  }
  decodeAudioData(_wav?: ArrayBuffer) {
    return Promise.resolve({ duration: 1 });
  }
  node(kind) {
    const obj = {
      kind,
      connect(out) {
        this.output = out;
        return out;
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
      start(...args) {
        starts.push({ obj, args });
      },
      stop() {
        this.stopped = true;
        this.onended?.();
      },
    };
    nodes.push(obj);
    return obj;
  }
  createBufferSource() {
    return this.node('source');
  }
  createBiquadFilter() {
    return this.node('filter');
  }
  createGain() {
    return this.node('gain');
  }
  createDynamicsCompressor() {
    return this.node('compressor');
  }
  createWaveShaper() {
    return this.node('shaper');
  }
}
Object.assign(globalThis, {
  window: {
    AudioContext: Audio,
    RTCPeerConnection: class {},
    speechSynthesis: {
      speak() {
        throw new Error('System voices are forbidden');
      },
    },
    SpeechRecognition: class {
      constructor() {
        throw new Error('Browser ASR is forbidden');
      }
    },
  },
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      getUserMedia() {
        throw new Error('Playback must not open the mic');
      },
    },
  },
});
let enabled = false,
  fail = false,
  requests = [],
  source = [];
Object.assign(globalThis, {
  fetch: async (path) => {
    requests.push(path);
    if (path.endsWith('/status')) return Response.json({ enabled });
    return fail
      ? Response.json({ code: 'provider_key_rejected' }, { status: 502 })
      : new Response(new Uint8Array([1, 2]));
  },
});
function setup() {
  let ready;
  const mode = new Promise((resolve) => (ready = resolve));
  const radio = createTowerRadio({
    onStatus() {},
    onTranscript() {},
    onAvailability: ready,
    onVoiceSource: (...v) => source.push(v),
  });
  return { radio, mode };
}
const { radio: disabled, mode: disabledMode } = setup();
// An anonymous cue exercises the neutral receiver without random variation.
const line = { scenario: 'sfoPacific', id: '', action: 'land', rwy: '27' };
assert.equal(await disabledMode, false);
assert.equal(disabled.say(line), false);
assert.equal(disabled.start(false, 'sfoPacific'), false);
assert.deepEqual(requests, ['./api/radio/status']);
assert.deepEqual(source.pop(), ['unavailable', 'missing_key']);
enabled = true;
const { radio: realtime, mode: realtimeMode } = setup();
assert.equal(await realtimeMode, true);
realtime.unlock();
fail = true;
realtime.say(line);
await new Promise((resolve) => setImmediate(resolve));
assert.deepEqual(source.pop(), ['unavailable', 'provider_key_rejected']);
assert.equal(starts.length, 0);
fail = false;
realtime.say(line);
await new Promise((resolve) => setImmediate(resolve));
assert.deepEqual(source.pop(), ['openai']);
assert.equal(requests.at(-1), './api/radio/readback');
assert.equal(starts.length, 6);
const [openClick, openStatic, releaseClick, releaseStatic, hiss, voice] =
  starts;
assert.equal(openClick.obj.output.frequency.value, 1920);
assert.equal(releaseClick.obj.output.frequency.value, 2100);
assert.notEqual(openClick.obj.buffer, releaseClick.obj.buffer);
for (const cue of [openClick, openStatic])
  assert(
    cue.args[0] + cue.args[2] < voice.args[0],
    'opening cues clear the first syllable',
  );
for (const cue of [releaseClick, releaseStatic])
  assert(
    cue.args[0] > voice.args[0] + 1,
    'closing cues follow the last syllable',
  );
assert(
  releaseStatic.args[0] + releaseStatic.args[2] < voice.args[0] + 1 + 0.112,
);
assert.equal(hiss.obj.loop, true, 'hiss only runs over the transmission');
assert.equal(hiss.args[0], voice.args[0]);
assert.equal(hiss.args[2], 1);
const destination = nodes.find((node) => node instanceof Audio).destination;
function checkStaticFilter(cue, output) {
  const first = cue.obj.output.output.output;
  for (const filter of [first, first.output])
    assert.deepEqual(
      [filter.type, filter.frequency.value, filter.Q.value],
      ['lowpass', 2100, -2],
    );
  assert.equal(first.output.output, output);
}
for (const cue of [openStatic, releaseStatic, hiss]) {
  const band = cue.obj.output;
  assert.equal(cue.obj.buffer.sampleRate, 24000);
  assert.deepEqual(
    [band.type, band.frequency.value, band.Q.value],
    ['bandpass', 950, 0.55],
  );
}
for (const cue of [openClick, releaseClick, openStatic, releaseStatic, hiss])
  checkStaticFilter(cue, destination);
const chain = voice.obj.output;
assert.deepEqual(
  [
    chain.type,
    chain.frequency.value,
    chain.output.type,
    chain.output.frequency.value,
  ],
  ['highpass', 520, 'lowpass', 2580],
);
const chest = chain.output.output,
  presence = chest.output,
  comp = presence.output,
  saturation = comp.output;
assert.deepEqual(
  [chest.type, chest.gain.value, presence.type, presence.gain.value],
  ['peaking', -3.5, 'peaking', 5],
);
assert.equal(comp.ratio.value, 6.5);
assert.equal(saturation.kind, 'shaper');
assert.deepEqual(
  [saturation.output.type, saturation.output.frequency.value],
  ['lowpass', 2840],
);
assert.equal(saturation.output.output.output, destination);

realtime.silence();
assert.ok(starts.every(({ obj }) => obj.stopped));
console.log(
  'PASS: no system fallback, neural VHF signal chain and bookends, mute cancels scheduled audio.',
);

class PhoneAudio extends Audio {
  state = 'suspended';
  finishResume: () => void;
  listeners: Record<string, () => void> = {};
  resumeCalls = 0;
  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }
  change(state) {
    this.state = state;
    this.listeners.statechange?.();
  }
  resume() {
    this.resumeCalls++;
    return new Promise<void>((resolve) => {
      this.finishResume = () => {
        this.change('running');
        resolve();
      };
    });
  }
}
Object.assign(window, { AudioContext: PhoneAudio });
const post = () => requests.filter((x) => x.endsWith('/readback')).length;
const flush = () => new Promise((resolve) => setImmediate(resolve));

// Opening call arrives in the same tap as AudioContext.resume(). Do not lose
// it to the asynchronous state change or spend a provider request before it.
const { radio: phone, mode: phoneMode } = setup();
assert.equal(await phoneMode, true);
const beforePhone = post();
phone.unlock();
const phoneContext = nodes.filter((x) => x instanceof PhoneAudio).at(-1);
phone.say(line);
await flush();
assert.equal(post(), beforePhone);
assert.equal(phoneContext.resumeCalls, 1);
phoneContext.finishResume();
await flush();
assert.equal(post(), beforePhone + 1);
assert.deepEqual(source.pop(), ['openai']);
phone.silence();

// Phone route changes while OpenAI is generating audio: retain returned WAV
// without paying/asking twice, then play through the same VHF chain on resume.
let returnWav;
const originalFetch = globalThis.fetch;
Object.assign(globalThis, {
  fetch: (path) => {
    if (path.endsWith('/readback')) {
      requests.push(path);
      return new Promise((resolve) => {
        returnWav = () => resolve(new Response(new Uint8Array([3, 4])));
      });
    }
    return originalFetch(path);
  },
});
const beforeInterrupt = post(),
  beforeGraph = starts.length;
phone.say(line);
assert.equal(post(), beforeInterrupt + 1);
phoneContext.change('interrupted');
returnWav();
await flush();
assert.equal(starts.length, beforeGraph);
assert.deepEqual(source.pop(), ['unavailable', 'audio_needs_tap']);
phone.unlock();
assert.equal(phoneContext.resumeCalls, 2);
phoneContext.finishResume();
await flush();
assert.equal(
  post(),
  beforeInterrupt + 1,
  'reuse buffered OpenAI audio on resume',
);
assert.equal(starts.length, beforeGraph + 6);
assert.deepEqual(source.pop(), ['openai']);
phone.silence();
globalThis.fetch = originalFetch;
console.log(
  'PASS: mobile audio unlock race and interruption recover without a second OpenAI request.',
);

const queuedRequests = [];
class OrderedAudio extends Audio {
  decodeAudioData(wav?: ArrayBuffer) {
    return Promise.resolve({ duration: 1, marker: new Uint8Array(wav)[0] });
  }
}
Object.assign(window, { AudioContext: OrderedAudio });
Object.assign(globalThis, {
  fetch: (path, init) => {
    if (path.endsWith('/status'))
      return Promise.resolve(Response.json({ enabled: true }));
    assert(path.endsWith('/readback'));
    const cue = JSON.parse(init.body);
    const n = cue.station === 'tower' ? 1 : Number(cue.radio);
    return new Promise((resolve, reject) => {
      queuedRequests.push({
        n,
        finish: () => resolve(new Response(Uint8Array.of(n))),
        signal: init.signal,
      });
      init.signal.addEventListener(
        'abort',
        () => reject(new Error('aborted')),
        {
          once: true,
        },
      );
    });
  },
});
const { radio: fastQueue, mode: fastQueueMode } = setup();
assert.equal(await fastQueueMode, true);
fastQueue.unlock();
await flush();
const priorStarts = starts.length;
fastQueue.say({
  scenario: 'sfoPacific',
  station: 'tower',
  action: 'land',
  id: 'JETBLUE 217',
});
for (let n = 2; n <= 4; n++)
  fastQueue.say({
    scenario: 'sfoPacific',
    radio: String(n),
    id: 'JETBLUE 217',
  });
assert.deepEqual(
  queuedRequests.map((r) => r.n),
  [1, 2],
  'generate just one ahead, before first speech',
);
queuedRequests[1].finish();
await flush();
assert.equal(
  starts.length,
  priorStarts,
  'faster second response must not jump the queue',
);
queuedRequests[0].finish();
await flush();
let voiceStarts = () =>
  starts.slice(priorStarts).filter(({ obj }) => obj.buffer?.marker);
assert.deepEqual(
  voiceStarts().map(({ obj }) => obj.buffer.marker),
  [1],
);
assert.equal(
  starts.length,
  priorStarts + 1,
  'local controller adds no clicks, carrier or squelch',
);
assert.equal(
  voiceStarts()[0].obj.output,
  nodes.filter((n) => n instanceof OrderedAudio).at(-1).destination,
  'local controller goes directly to the destination without EQ, saturation or compression',
);
voiceStarts().at(-1).obj.onended();
await new Promise((resolve) => setTimeout(resolve, 140));
assert.deepEqual(
  queuedRequests.map((r) => r.n),
  [1, 2, 3],
);
assert.deepEqual(
  voiceStarts().map(({ obj }) => obj.buffer.marker),
  [1, 2],
  'pilot plays after tower without a new provider wait',
);
fastQueue.silence();
assert(queuedRequests[2].signal.aborted, 'mute cancels prefetched calls');
await flush();
assert.deepEqual(
  queuedRequests.map((r) => r.n),
  [1, 2, 3],
  'fourth never requested after mute',
);
globalThis.fetch = originalFetch;
console.log(
  'PASS: prepares one readback ahead, plays in order, and cancels prefetched audio on mute.',
);

const { createVhfRadio } = await import('../playback/vhf.ts');
const captions = createVhfRadio();
await captions.unlock();
const context = captions.context as unknown as Audio & {
  getOutputTimestamp: () => { contextTime: number };
};
const visibility = [];
let output = 0;
context.getOutputTimestamp = () => ({ contextTime: output });
const current = captions.play({ duration: 1 } as AudioBuffer, {
  onSpeech: (audible) => visibility.push(audible),
});
const speech = starts.at(-1).obj;
context.currentTime = 7.2;
await new Promise((resolve) => setTimeout(resolve, 93));
assert.deepEqual(
  visibility,
  [],
  'caption must wait when output clock has not reached speech',
);
output = 7.2;
const tick = () => new Promise((resolve) => setTimeout(resolve, 30));
await tick();
assert.deepEqual(visibility, [true]);
context.state = 'suspended';
await tick();
context.state = 'running';
await tick();
assert.deepEqual(visibility, [true, false, true]);
speech.onended();
await tick();
assert.deepEqual(
  visibility,
  [true, false, true],
  'caption remains visible while queued speech still reaches the output',
);
output = 8.1;
await current.done;
assert.deepEqual(visibility, [true, false, true, false]);

context.currentTime = 7;
output = 7;
const cancelled = captions.play({ duration: 1 } as AudioBuffer, {
  onSpeech: (audible) => visibility.push(audible),
});
cancelled.stop();
output = 7.2;
await new Promise((resolve) => setTimeout(resolve, 95));
assert.deepEqual(visibility, [true, false, true, false]);

const muted = captions.play({ duration: 1 } as AudioBuffer, {
  filtered: false,
  onSpeech: (audible) => visibility.push(audible),
});
await tick();
muted.stop();
assert.deepEqual(visibility, [true, false, true, false, true, false]);
console.log(
  'PASS: radio text follows the audio-output clock through pauses, playback end, and cancellation.',
);

context.state = 'closed';
await captions.unlock();
captions.key('down');
assert.equal(
  starts.at(-1).obj.output.output.output,
  captions.context.destination,
);
const streamed = captions.stream({});
streamed.append([{ duration: 1 } as AudioBuffer]);
streamed.finish();
const streamedHiss = starts.findLast(({ obj }) => obj.loop);
checkStaticFilter(streamedHiss, captions.context.destination);
streamed.stop();
captions.silence();
