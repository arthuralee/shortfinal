export function createVhfRadio(
  onContextState?: (state: AudioContextState) => void,
) {
  let audio: AudioContext | null = null,
    noise: AudioBuffer | null = null,
    keys: Partial<Record<'down' | 'up', AudioBuffer>> = {};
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
        keys = {};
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
      noise = context.createBuffer(
        1,
        Math.ceil(context.sampleRate * 1.2),
        context.sampleRate,
      );
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++)
        samples[i] = Math.random() * 2 - 1;
    }
    return noise;
  }
  function squelch(duration = 0.05, at?: number, volume = 0.1) {
    if (audio?.state !== 'running') return;
    const start = at ?? audio.currentTime;
    const src = audio.createBufferSource(),
      band = audio.createBiquadFilter(),
      gain = audio.createGain();
    band.type = 'bandpass';
    band.frequency.value = 1740;
    band.Q.value = 0.74;
    src.buffer = noiseBuffer(audio);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration - 0.003);
    gain.gain.linearRampToValueAtTime(0, start + duration);
    src.connect(band).connect(gain).connect(audio.destination);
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
    src.connect(band).connect(gain).connect(audio.destination);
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
  function silence() {
    for (const burst of bursts) {
      try {
        burst.stop();
      } catch {}
    }
    bursts.clear();
  }
  function play(
    buffer: AudioBuffer,
    {
      filtered = true,
      onSpeech,
    }: { filtered?: boolean; onSpeech?: (audible: boolean) => void } = {},
  ) {
    const context = audio;
    if (!context) throw new Error('Radio playback requires an audio context');
    const src = context.createBufferSource(),
      effect: AudioNode[] = [src];
    src.buffer = buffer;
    const now = context.currentTime,
      leadTime = filtered ? 0.074 : 0.014,
      start = now + leadTime,
      end = start + buffer.duration;
    let carrier: AudioBufferSourceNode | null = null;
    if (filtered) {
      const eq = (type: BiquadFilterType, hz: number, q: number, db = 0) => {
        const node = context.createBiquadFilter();
        node.type = type;
        node.frequency.value = hz;
        node.Q.value = q;
        if (db) node.gain.value = db;
        effect.push(node);
        return node;
      };
      const high = eq('highpass', 520, 0.72),
        low = eq('lowpass', 2580, 0.71);
      const chest = eq('peaking', 680, 0.92, -3.5),
        presence = eq('peaking', 1450, 1.25, 5);
      const compressor = context.createDynamicsCompressor(),
        clip = context.createWaveShaper(),
        gain = context.createGain();
      effect.push(compressor, clip, gain);
      compressor.threshold.value = -29;
      compressor.knee.value = 8;
      compressor.ratio.value = 6.5;
      compressor.attack.value = 0.0025;
      compressor.release.value = 0.07;
      clip.curve = curve;
      clip.oversample = '2x';
      gain.gain.value = 0.6;
      // Strip the high harmonics added by the receiver saturation. The
      // second low-pass is deliberately gentler to preserve consonants.
      const speaker = eq('lowpass', 2840, 0.72);
      src
        .connect(high)
        .connect(low)
        .connect(chest)
        .connect(presence)
        .connect(compressor)
        .connect(clip)
        .connect(speaker)
        .connect(gain)
        .connect(context.destination);
      key('down', { at: now + 0.005, receive: true });
      squelch(0.041, now + 0.022, 0.23);
      key('up', { at: end + 0.007, receive: true });
      squelch(0.089, end + 0.015, 0.25);
      carrier = context.createBufferSource();
      const hissBand = eq('bandpass', 2050, 0.82),
        hiss = context.createGain();
      effect.push(carrier, hiss);
      carrier.buffer = noiseBuffer(context);
      carrier.loop = true;
      hiss.gain.setValueAtTime(0, start);
      hiss.gain.linearRampToValueAtTime(
        0.041,
        start + Math.min(0.012, buffer.duration / 4),
      );
      hiss.gain.setValueAtTime(
        0.041,
        end - Math.min(0.016, buffer.duration / 4),
      );
      hiss.gain.linearRampToValueAtTime(0, end);
      carrier.connect(hissBand).connect(hiss).connect(context.destination);
    } else {
      src.connect(context.destination);
    }
    let stopped = false,
      audible = false,
      speechTimer: ReturnType<typeof setTimeout>;
    let finishPlayback: () => void;
    const done = new Promise<void>((resolve) => (finishPlayback = resolve));
    function setAudible(value: boolean) {
      if (audible === value) return;
      audible = value;
      onSpeech?.(value);
    }
    function followOutput() {
      // The render clock and the source's ended event can run ahead of the
      // samples reaching the speakers, including on Bluetooth devices.
      const outputTime = context.getOutputTimestamp?.().contextTime;
      const heard =
        outputTime !== undefined && Number.isFinite(outputTime)
          ? outputTime
          : context.currentTime -
            (context.baseLatency ?? 0) -
            (context.outputLatency ?? 0);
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
        try {
          carrier?.stop();
        } catch {}
        try {
          src.stop();
        } catch {}
      },
    };
  }
  return {
    unlock,
    key,
    silence,
    play,
    get context() {
      return audio;
    },
  };
}
