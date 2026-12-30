import assert from 'node:assert/strict';
import {
  DEFAULT_RADIO_TEMPO,
  compressSpeech,
  pilotRadioTempo,
  tightenRadioPauses,
  withRadioTempo,
} from '../playback/radio-tempo.ts';
import { createVhfRadio } from '../playback/vhf.ts';
for (const hz of [24000, 48000]) {
  const frequency = 193;
  const mono = Float32Array.from(
    { length: Math.round(hz * 1.9) },
    (_, i) => 0.55 * Math.sin((i / hz) * frequency * 2 * Math.PI),
  );
  const inverted = mono.map((a) => -a);
  const inBuf = [mono, inverted];
  assert.equal(compressSpeech(inBuf, hz, 1), inBuf);
  for (const tempo of [1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 2]) {
    const [fast, other] = compressSpeech(inBuf, hz, tempo);
    assert.equal(fast.length, Math.round(mono.length / tempo));
    let rising = 0;
    for (let i = 1; i < fast.length; i++) {
      assert(Number.isFinite(fast[i]));
      if (fast[i - 1] < 0 && fast[i] >= 0) rising++;
      assert(Math.abs(fast[i] + other[i]) < 1e-6, 'channels share seam timing');
    }
    const measured = (rising * hz) / fast.length;
    assert(
      Math.abs(measured - frequency) < 5,
      tempo + '× should keep the same note, got ' + measured,
    );
    const out = withRadioTempo(
      {
        createBuffer(n, length, sampleRate) {
          const channels = Array.from(
            { length: n },
            () => new Float32Array(length),
          );
          return {
            numberOfChannels: n,
            length,
            sampleRate,
            duration: length / sampleRate,
            getChannelData: (i) => channels[i],
          };
        },
      } as unknown as AudioContext,
      {
        numberOfChannels: 2,
        length: mono.length,
        sampleRate: hz,
        getChannelData: (i) => inBuf[i],
      } as AudioBuffer,
      tempo,
    );
    assert.equal(out.sampleRate, hz);
    assert.equal(out.length, fast.length);
    assert.deepEqual(out.getChannelData(0), fast);
  }
}
assert.equal(DEFAULT_RADIO_TEMPO, 1.4);
assert.equal(pilotRadioTempo(), 1.35);
const pilots = ['SINGAPORE 32', 'UNITED 234', 'UNITED 876', 'JETBLUE 2634'];
const speeds = pilots.map(pilotRadioTempo);
assert.ok(speeds.every((speed) => speed >= 1.3 && speed <= 1.4));
assert.ok(new Set(speeds).size > 1);
for (const hz of [24000, 48000]) {
  const samples = (ms) => Math.round((hz * ms) / 1000);
  const track = new Float32Array(samples(1200));
  track.fill(0.2, samples(100), samples(300));
  track.fill(0.16, samples(640), samples(850));
  track.fill(0.18, samples(970), samples(1100));
  const compact = tightenRadioPauses([track], hz)[0];
  assert.equal(
    compact.length,
    samples(676),
    'keep 18ms at each edge and 50ms between phrases',
  );
  for (const amplitude of [0.2, 0.16, 0.18]) {
    const count = (xs) =>
      xs.filter((x) => Math.abs(x - amplitude) < 1e-6).length;
    assert.equal(
      count(compact),
      count(track),
      'retain every audible phrase sample',
    );
  }
  const quietConsonant = track.slice();
  quietConsonant.fill(0.003, samples(450), samples(475));
  const consonantTest = tightenRadioPauses([quietConsonant], hz)[0];
  assert.equal(
    consonantTest.filter((x) => Math.abs(x - 0.003) < 1e-6).length,
    samples(25),
    'quiet fricative is not erased',
  );
}
for (const hz of [24000, 48000]) {
  const pilot = { peak: 0 };
  const word = new Float32Array(hz * 0.16).fill(0.5);
  tightenRadioPauses([word], hz, pilot);
  const quiet = new Float32Array(word.length);
  for (let i = 0; i < quiet.length; i += hz * 0.01) quiet[i] = 0.007;
  assert.deepEqual(tightenRadioPauses([quiet], hz, pilot), []);
  const consonant = quiet.slice();
  consonant.fill(0.003, hz * 0.06, hz * 0.09);
  const [preserved] = tightenRadioPauses([consonant], hz, pilot);
  assert.equal(
    preserved.filter((x) => Math.abs(x - 0.003) < 1e-6).length,
    hz * 0.03,
  );
  const softWord = new Float32Array(word.length).fill(0.001);
  assert.equal(
    tightenRadioPauses([softWord], hz, { peak: 0 })[0],
    softWord,
    'a new transmission has its own reference level',
  );
  const full = new Float32Array(word.length * 4);
  full.set(word);
  full.set(quiet, word.length);
  full.set(word, 3 * word.length);
  const [trimmed] = tightenRadioPauses([full], hz, { peak: 0 });
  assert.equal(trimmed.length, word.length * 2 + hz * 0.05);
}
const starts = [];
class Context {
  state = 'running';
  sampleRate = 24000;
  currentTime = 9;
  destination = {};
  createBuffer(ch, len) {
    const samples = new Float32Array(len);
    return { getChannelData: () => samples };
  }
  make() {
    return {
      frequency: {},
      Q: {},
      gain: {},
      connect(other) {
        this.output = other;
        return other;
      },
      disconnect() {},
      start(t, offset, duration) {
        starts.push({ t, offset, duration, node: this });
      },
      stop() {
        this.stopped = true;
      },
    };
  }
  createBiquadFilter() {
    return this.make();
  }
  createGain() {
    return this.make();
  }
  createBufferSource() {
    return this.make();
  }
}
Object.assign(globalThis, { window: { AudioContext: Context } });
const radio = createVhfRadio();
assert.equal(await radio.unlock(), true);
assert(radio.key('down'));
assert(radio.key('up'));
assert(!Reflect.apply(radio.key, radio, ['invalid']));
assert.deepEqual(
  starts.map((x) => x.duration),
  [0.031, 0.081],
);
assert.notEqual(starts[0].node.buffer, starts[1].node.buffer);
for (const { node } of starts)
  assert(node.buffer.getChannelData(0).some((x) => Math.abs(x) > 0.01));
radio.silence();
assert(starts.every((x) => x.node.stopped));
console.log(
  'PASS: pitch-preserving timing, conservative pause trimming, synced channels, and separate, cancellable TX key sounds.',
);
