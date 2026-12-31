import { neutralReceiver } from './reception.ts';
type Receiver = typeof neutralReceiver;
interface VoiceOptions {
  receiver?: Receiver;
  filtered?: boolean;
  onSpeech?: (audible: boolean) => void;
}

function outputTime(context: AudioContext) {
  // The source's render clock can run ahead of the speakers on Bluetooth.
  const heard = context.getOutputTimestamp?.().contextTime;
  return heard !== undefined && Number.isFinite(heard)
    ? heard
    : context.currentTime -
        (context.baseLatency ?? 0) -
        (context.outputLatency ?? 0);
}

function stopSource(source: AudioBufferSourceNode) {
  try {
    source.stop();
  } catch {}
}

export function createVhfRadio(
  onContextState?: (state: AudioContextState) => void,
) {
  let audio: AudioContext | null = null,
    noise: AudioBuffer | null = null,
    staticFilter: BiquadFilterNode | null = null,
    keys: Partial<Record<'down' | 'up', AudioBuffer>> = {};
  let overlapAudio: AudioBuffer | undefined;
  const bursts = new Set<{ stop(): void }>();
  const curve = Float32Array.from({ length: 513 }, (_, i) =>
    Math.tanh(4.0 * (i / 256 - 1)),
  );
  // Call resume synchronously from the player's tap. Check its outcome
  // separately, since mobile browsers don't make the context usable instantly.
  function unlock() {
    try {
      const Context =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if ((!audio || audio.state === 'closed') && Context) {
        const context = (audio = new Context());
        noise = null;
        staticFilter = null;
        keys = {};
        overlapAudio = undefined;
        if (typeof document !== 'undefined')
          void fetch('./vhf-overlap.wav')
            .then((response) => response.arrayBuffer())
            .then((data) => context.decodeAudioData(data))
            .then((buffer) => {
              if (audio === context) overlapAudio = buffer;
            })
            .catch(() => {});
        context.addEventListener?.('statechange', () => {
          if (audio === context) onContextState?.(context.state);
        });
      }
      if (!audio) return Promise.resolve(false);
      const context = audio;
      if (context.state === 'running') return Promise.resolve(true);
      if (!context.resume) return Promise.resolve(false);
      return Promise.resolve(context.resume()).then(
        () => audio === context && context.state === 'running',
        () => false,
      );
    } catch {
      return Promise.resolve(false);
    }
  }
  function noiseBuffer(context: AudioContext) {
    if (!noise) {
      // Keep white-noise power per Hz independent of the output device.
      const rate = 24000;
      noise = context.createBuffer(1, Math.ceil(rate * 1.2), rate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++)
        samples[i] = Math.random() * 2 - 1;
    }
    return noise;
  }
  function noiseBand(context: AudioContext) {
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 950;
    band.Q.value = 0.55;
    return band;
  }
  function staticOutput(context: AudioContext) {
    if (!staticFilter) {
      // Quiet, noise-like intervals on both KSFO feeds put about 95% of
      // their energy below 2.1 kHz. The steeper edge may reflect encoding.
      const first = context.createBiquadFilter(),
        second = context.createBiquadFilter();
      for (const filter of [first, second]) {
        filter.type = 'lowpass';
        filter.frequency.value = 2100;
        filter.Q.value = -2; // Web Audio low-pass Q is in dB.
      }
      first.connect(second).connect(context.destination);
      staticFilter = first;
    }
    return staticFilter;
  }
  function squelch(duration = 0.05, at?: number, volume = 0.1) {
    if (audio?.state !== 'running') return;
    const start = at ?? audio.currentTime;
    const src = audio.createBufferSource(),
      band = noiseBand(audio),
      gain = audio.createGain();
    src.buffer = noiseBuffer(audio);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.003);
    gain.gain.linearRampToValueAtTime(0, start + duration);
    src.connect(band).connect(gain).connect(staticOutput(audio));
    bursts.add(src);
    src.onended = () => {
      bursts.delete(src);
      src.disconnect();
      band.disconnect();
      gain.disconnect();
    };
    src.start(start, 0, duration);
  }
  // Quiet, very short TX cues; no continuous noise is played into an open mic.
  function key(
    kind: 'down' | 'up',
    { at = audio?.currentTime, receive = false } = {},
  ) {
    if (audio?.state !== 'running' || !['down', 'up'].includes(kind))
      return false;
    const down = kind === 'down',
      duration = down ? 0.031 : 0.081,
      hz = audio.sampleRate;
    if (!keys[kind]) {
      const buffer = audio.createBuffer(1, Math.ceil(hz * duration), hz),
        pcm = buffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < pcm.length; i++) {
        const t = i / hz,
          rand = 2 * Math.random() - 1;
        last = 0.72 * last + 0.28 * rand;
        const impulse =
          (rand * 0.55 +
            Math.sin(2 * Math.PI * (down ? 670 : 540) * t) * 0.68) *
          Math.exp(-t / (down ? 0.0038 : 0.0028));
        const tail =
          (rand - last) *
          Math.exp(-t / (down ? 0.007 : 0.022)) *
          (down ? 0.18 : 0.33);
        const release = down
          ? 0
          : Math.sin(2 * Math.PI * 1280 * t) *
            Math.exp(-Math.abs(t - 0.016) / 0.004) *
            0.16;
        pcm[i] =
          (impulse + tail + release) *
          Math.min(1, i / (hz * 0.0007), (pcm.length - i) / (hz * 0.003));
      }
      keys[kind] = buffer;
    }
    const src = audio.createBufferSource(),
      band = audio.createBiquadFilter(),
      gain = audio.createGain();
    band.type = 'bandpass';
    band.frequency.value = receive ? (down ? 1920 : 2100) : down ? 1250 : 1650;
    band.Q.value = 0.74;
    gain.gain.value = receive ? (down ? 0.34 : 0.28) : down ? 0.21 : 0.25;
    src.buffer = keys[kind];
    src
      .connect(band)
      .connect(gain)
      .connect(receive ? staticOutput(audio) : audio.destination);
    bursts.add(src);
    src.onended = () => {
      bursts.delete(src);
      src.disconnect();
      band.disconnect();
      gain.disconnect();
    };
    src.start(at, 0, duration);
    return true;
  }
  function overlap() {
    if (!overlapAudio || audio?.state !== 'running') return;
    const src = audio.createBufferSource();
    const gain = audio.createGain();
    src.buffer = overlapAudio;
    gain.gain.value = 0.48;
    src.connect(gain).connect(audio.destination);
    bursts.add(src);
    src.onended = () => {
      bursts.delete(src);
      src.disconnect();
      gain.disconnect();
    };
    src.start();
  }
  function silence() {
    for (const burst of bursts) {
      try {
        burst.stop();
      } catch {}
    }
    bursts.clear();
  }
  function voiceOutput(
    context: AudioContext,
    effect: AudioNode[],
    receiver: Receiver,
  ) {
    const eq = (type: BiquadFilterType, hz: number, q: number, db = 0) => {
      const node = context.createBiquadFilter();
      node.type = type;
      node.frequency.value = hz;
      node.Q.value = q;
      if (db) node.gain.value = db;
      effect.push(node);
      return node;
    };
    const high = eq('highpass', receiver.high, 0.72),
      low = eq('lowpass', receiver.low, 0.71);
    const chest = eq('peaking', 680, 0.92, receiver.chest),
      presence = eq('peaking', 1450, 1.25, receiver.presence);
    const compressor = context.createDynamicsCompressor(),
      clip = context.createWaveShaper(),
      gain = context.createGain();
    effect.push(compressor, clip, gain);
    compressor.threshold.value = -29;
    compressor.knee.value = 8;
    compressor.ratio.value = receiver.ratio;
    compressor.attack.value = 0.0025;
    compressor.release.value = 0.07;
    clip.curve = curve;
    clip.oversample = '2x';
    gain.gain.value = receiver.gain;
    // Strip the high harmonics added by the receiver saturation. The
    // second low-pass is deliberately gentler to preserve consonants.
    const speaker = eq('lowpass', 2840, 0.72);
    high
      .connect(low)
      .connect(chest)
      .connect(presence)
      .connect(compressor)
      .connect(clip)
      .connect(speaker)
      .connect(gain)
      .connect(context.destination);
    return high;
  }
  function openChannel(now: number, receiver: Receiver) {
    key('down', { at: now + 0.005, receive: true });
    squelch(0.041, now + 0.022, 0.23 * receiver.squelch);
  }
  function closeChannel(end: number, receiver: Receiver) {
    key('up', { at: end + 0.007, receive: true });
    squelch(0.089, end + 0.015, 0.25 * receiver.squelch);
  }
  function createCarrier(
    context: AudioContext,
    effect: AudioNode[],
    receiver: Receiver,
  ) {
    const source = context.createBufferSource(),
      band = noiseBand(context),
      hiss = context.createGain();
    effect.push(source, band, hiss);
    source.buffer = noiseBuffer(context);
    source.loop = true;
    hiss.gain.value = 0;
    source.connect(band).connect(hiss).connect(staticOutput(context));
    if (receiver.cabin) {
      const cabin = context.createBiquadFilter(),
        mix = context.createGain();
      cabin.type = 'bandpass';
      cabin.frequency.value = 440;
      cabin.Q.value = 0.9;
      mix.gain.value = receiver.cabin / receiver.hiss;
      source.connect(cabin).connect(mix).connect(hiss);
      effect.push(cabin, mix);
    }
    let release = 0;
    function envelope(start: number, end: number, extend = false) {
      if (extend) hiss.gain.cancelScheduledValues(release);
      else {
        hiss.gain.setValueAtTime(0, start);
        hiss.gain.linearRampToValueAtTime(
          receiver.hiss,
          start + Math.min(0.012, (end - start) / 4),
        );
      }
      release = end - Math.min(0.016, (end - start) / 4);
      hiss.gain.setValueAtTime(receiver.hiss, release);
      hiss.gain.linearRampToValueAtTime(0, end);
    }
    return { source, envelope };
  }
  function play(
    buffer: AudioBuffer,
    {
      filtered = true,
      onSpeech,
      receiver = neutralReceiver,
    }: VoiceOptions = {},
  ) {
    if (!audio) throw new Error('Radio playback requires an audio context');
    const context = audio;
    const src = context.createBufferSource(),
      effect: AudioNode[] = [src];
    src.buffer = buffer;
    src.connect(
      filtered ? voiceOutput(context, effect, receiver) : context.destination,
    );
    const now = context.currentTime,
      leadTime = filtered ? 0.074 : 0.014,
      start = now + leadTime,
      end = start + buffer.duration;
    let carrier: AudioBufferSourceNode | undefined;
    if (filtered) {
      openChannel(now, receiver);
      closeChannel(end, receiver);
      const hiss = createCarrier(context, effect, receiver);
      hiss.envelope(start, end);
      carrier = hiss.source;
    }
    let stopped = false,
      audible = false,
      speechTimer: ReturnType<typeof setTimeout>;
    let finishPlayback: () => void = () => {};
    const done = new Promise<void>((resolve) => (finishPlayback = resolve));
    function setAudible(value: boolean) {
      if (audible === value) return;
      audible = value;
      onSpeech?.(value);
    }
    function followOutput() {
      const heard = outputTime(context);
      const finished = context.state === 'closed' || heard >= end;
      setAudible(context.state === 'running' && heard >= start && !finished);
      if (finished) finishPlayback();
      else if (!stopped) speechTimer = setTimeout(followOutput, 12);
    }
    src.onended = () => {
      for (const node of effect) node.disconnect();
      if (!onSpeech) finishPlayback();
    };
    carrier?.start(start, 0, buffer.duration);
    src.start(start);
    if (onSpeech) speechTimer = setTimeout(followOutput, leadTime * 1000);
    return {
      done,
      stop() {
        if (stopped) return;
        stopped = true;
        clearTimeout(speechTimer);
        setAudible(false);
        finishPlayback();
        if (carrier) stopSource(carrier);
        stopSource(src);
      },
    };
  }
  function stream({
    filtered = true,
    onSpeech,
    receiver = neutralReceiver,
  }: VoiceOptions) {
    if (!audio) throw new Error('Radio playback requires an audio context');
    const clock = audio;
    const effect: AudioNode[] = [];
    const output = filtered
      ? voiceOutput(clock, effect, receiver)
      : clock.destination;
    const carrier = filtered
      ? createCarrier(clock, effect, receiver)
      : undefined;
    const sources = new Set<AudioBufferSourceNode>();
    const intervals: { start: number; end: number }[] = [];
    let end: number | undefined;
    let finished = false;
    let tailPending = filtered;
    let stopped = false;
    let audible = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolveDone: () => void = () => {};
    const done = new Promise<void>((resolve) => (resolveDone = resolve));

    function setAudible(value: boolean) {
      if (audible === value) return;
      audible = value;
      onSpeech?.(value);
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      for (const source of sources) stopSource(source);
      if (carrier) stopSource(carrier.source);
      for (const node of effect) node.disconnect();
      setAudible(false);
      resolveDone();
    }

    function followOutput() {
      playTail();
      const heard = outputTime(clock);
      while (intervals.length && intervals[0].end <= heard) intervals.shift();
      if (
        clock.state === 'closed' ||
        (finished && !tailPending && !intervals.length)
      ) {
        stop();
        return;
      }
      setAudible(
        clock.state === 'running' &&
          !!intervals.length &&
          intervals[0].start <= heard,
      );
      if (!stopped) timer = setTimeout(followOutput, 12);
    }

    // Leave enough lead time to safely reuse the carrier's fade across chunks.
    function needsBuffer() {
      return end === undefined || end < clock.currentTime + 0.022;
    }

    function append(buffers: AudioBuffer[]) {
      if (!buffers.length || stopped) return;
      const now = clock.currentTime;
      const previousEnd = end;
      const first = previousEnd === undefined;
      const start = first
        ? now + (filtered ? 0.074 : 0.014)
        : Math.max(previousEnd, now + 0.022);
      let at = start;
      for (const buffer of buffers) {
        const source = clock.createBufferSource();
        source.buffer = buffer;
        source.connect(output);
        sources.add(source);
        source.onended = () => {
          sources.delete(source);
          source.disconnect();
        };
        source.start(at);
        at += buffer.duration;
      }
      const previous = intervals.at(-1);
      if (previous?.end === start) previous.end = at;
      else intervals.push({ start, end: at });
      carrier?.envelope(start, at, previousEnd === start);
      end = at;
      if (first) {
        if (filtered) openChannel(now, receiver);
        carrier?.source.start(start);
        timer = setTimeout(followOutput, (start - now) * 1000);
      }
    }

    function finish() {
      finished = true;
      if (end === undefined) stop();
      else playTail();
    }

    function playTail() {
      if (
        !finished ||
        !tailPending ||
        end === undefined ||
        clock.state !== 'running'
      )
        return;
      tailPending = false;
      closeChannel(Math.max(end, clock.currentTime), receiver);
    }

    return { done, stop, needsBuffer, append, finish };
  }
  return {
    unlock,
    key,
    overlap,
    silence,
    play,
    stream,
    get context() {
      return audio;
    },
  };
}
