import type { EngineSound } from './scene.ts';

export function smooth(
  param: AudioParam,
  value: number,
  now: number,
  speed: number,
) {
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, speed);
}

function makeNoise(context: AudioContext) {
  // The buffer is shared by staggered loops. A short overlap removes wrap clicks.
  const length = context.sampleRate * 4;
  const overlap = Math.round(context.sampleRate * 0.04);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  let low = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    low = 0.94 * low + 0.06 * white;
    samples[i] = 0.52 * white + 1.4 * low;
  }
  for (let i = 0; i < overlap; i++) {
    const white = Math.random() * 2 - 1;
    low = 0.94 * low + 0.06 * white;
    const mix = i / overlap;
    samples[i] = (0.52 * white + 1.4 * low) * (1 - mix) + samples[i] * mix;
  }
  return buffer;
}

function filter(
  context: AudioContext,
  type: BiquadFilterType,
  frequency: number,
  q = 0.65,
) {
  const stage = context.createBiquadFilter();
  stage.type = type;
  stage.frequency.value = frequency;
  stage.Q.value = q;
  return stage;
}

export function createAudioGraph(context: AudioContext) {
  const buffer = makeNoise(context);
  const stops: (() => void)[] = [];
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);

  function loop(offset: number) {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start(0, offset);
    stops.push(() => source.stop());
    return source;
  }

  function weatherLayer(
    offset: number,
    high: number,
    low: number,
    drift: number,
    depth: number,
    pan: number,
  ) {
    const loudness = context.createGain();
    loudness.gain.value = 0;
    const swell = context.createGain();
    swell.gain.value = 1 - depth;
    const lfo = context.createOscillator();
    lfo.frequency.value = drift;
    const lfoDepth = context.createGain();
    lfoDepth.gain.value = depth;
    const stereo = context.createStereoPanner();
    stereo.pan.value = pan;
    const first = filter(context, 'highpass', high);
    const second = filter(context, 'lowpass', low);
    loop(offset).connect(first).connect(second).connect(swell);
    swell.connect(loudness).connect(stereo).connect(master);
    lfo.connect(lfoDepth).connect(swell.gain);
    lfo.start();
    stops.push(() => lfo.stop());
    return loudness.gain;
  }

  const wind = weatherLayer(0, 42, 285, 0.16, 0.37, -0.12);
  const rainLeft = weatherLayer(0.7, 310, 1510, 0.21, 0.17, -0.56);
  const rainRight = weatherLayer(2.4, 420, 1870, 0.27, 0.14, 0.56);

  const fan = context.createPeriodicWave(
    new Float32Array(7),
    Float32Array.of(0, 1, 0.33, 0.13, 0.08, 0.05, 0.17),
  );

  function engineVoice(index: number) {
    const noise = context.createGain();
    const tone = context.createGain();
    const loudness = context.createGain();
    const pan = context.createStereoPanner();
    const ceiling = filter(context, 'lowpass', 145);
    const floor = filter(context, 'highpass', 35);
    const motor = context.createOscillator();

    noise.gain.value = 0;
    tone.gain.value = 0;
    loudness.gain.value = 0;
    motor.frequency.value = 70;
    motor.setPeriodicWave(fan);

    loop(0.34 + 0.61 * index)
      .connect(noise)
      .connect(floor);
    motor.connect(tone).connect(floor);
    floor.connect(ceiling).connect(loudness).connect(pan).connect(master);
    motor.start();
    stops.push(() => motor.stop());

    return {
      apply(sound: EngineSound, now: number) {
        smooth(pan.pan, sound.pan, now, 0.16);
        smooth(ceiling.frequency, sound.cutoff, now, 0.26);
        smooth(motor.frequency, sound.pitch, now, 0.37);
        smooth(tone.gain, sound.tone, now, 0.25);
        smooth(noise.gain, sound.noise, now, 0.21);
        smooth(loudness.gain, sound.gain, now, 0.27);
      },
      fade(now: number) {
        smooth(loudness.gain, 0, now, 0.09);
      },
    };
  }

  return {
    master: master.gain,
    engineVoice,
    weather(rain: number, windSpeedGain: number, now: number) {
      smooth(rainLeft, rain, now, 0.58);
      smooth(rainRight, rain * 0.8, now, 0.64);
      smooth(wind, windSpeedGain, now, 0.72);
    },
    stop() {
      for (const stop of stops) stop();
      master.disconnect();
    },
  };
}
