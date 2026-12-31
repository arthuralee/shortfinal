export const pcmSampleRate = 24_000;

function createPcmEncoder(inputRate: number) {
  // Average overlapping input samples and carry fractional intervals across frames.
  let remaining = inputRate;
  let total = 0;
  return (samples: Float32Array) => {
    const pcm = new DataView(
      new ArrayBuffer(
        Math.ceil((samples.length * pcmSampleRate) / inputRate) * 2,
      ),
    );
    let offset = 0;
    for (const sample of samples) {
      let duration = pcmSampleRate;
      while (duration > 0) {
        const step = Math.min(duration, remaining);
        total += sample * step;
        duration -= step;
        remaining -= step;
        if (remaining) continue;
        const value = Math.max(-1, Math.min(1, total / inputRate));
        pcm.setInt16(offset, value < 0 ? value * 32768 : value * 32767, true);
        offset += 2;
        remaining = inputRate;
        total = 0;
      }
    }
    return pcm.buffer.slice(0, offset);
  };
}

interface PcmCallbacks {
  onFrame(frame: ArrayBuffer): void;
  onFlushed(): void;
  onFailure(): void;
}

const modules = new WeakMap<AudioContext, Promise<boolean>>();
export function preparePcmModule(context: AudioContext | null) {
  if (!context?.audioWorklet || !window.AudioWorkletNode) return;
  const pending = modules.get(context);
  if (pending) return pending;
  const loaded = context.audioWorklet
    .addModule(new URL('./pcm-worklet.js?no-inline', import.meta.url).href)
    .then(
      () => true,
      () => {
        modules.delete(context);
        return false;
      },
    );
  modules.set(context, loaded);
  return loaded;
}

export function createPcmCapture(shared: AudioContext | null = null) {
  const Context = window.AudioContext;
  const Worklet = window.AudioWorkletNode;
  if (!Context || !Worklet) return;
  let context: AudioContext;
  try {
    context = shared ?? new Context();
  } catch {
    return;
  }
  const module = preparePcmModule(context);
  if (!module) {
    if (!shared) void context.close().catch(() => {});
    return;
  }
  let loaded = false;
  void module.then((ready) => {
    loaded = ready;
  });
  void context.resume().catch(() => {});

  let node: AudioWorkletNode | undefined;
  let gate: AudioParam | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let closed = false;
  let nextTurn = 0;
  let active: (PcmCallbacks & { turn: number }) | undefined;

  function prepare(stream: MediaStream) {
    // Start the recorder immediately on a cold hold while the worklet loads.
    if (loaded) attach(stream);
    else void module?.then((ready) => (ready ? attach(stream) : close()));
  }

  function attach(stream: MediaStream) {
    if (closed) return;
    try {
      const worklet = new Worklet(context, 'radio-pcm-capture', {
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      node = worklet;
      gate = worklet.parameters.get('turn');
      if (!gate) return close();
      worklet.addEventListener('processorerror', () => {
        const failed = active;
        close();
        failed?.onFailure();
      });
      source = context.createMediaStreamSource(stream);
      source.connect(worklet);
      worklet.connect(context.destination);
    } catch {
      close();
    }
  }

  function start(callbacks: PcmCallbacks) {
    const parameter = gate;
    if (!node || !parameter || active) return;
    const port = node.port;
    const turn = ++nextTurn;
    const encode = createPcmEncoder(context.sampleRate);
    const capture = (active = { ...callbacks, turn });
    // Use the render clock for both edges so port message latency does not
    // determine which microphone samples enter the turn.
    const setTurn = (value: number) =>
      parameter.setValueAtTime(value, context.currentTime);
    function stop() {
      try {
        setTurn(0);
        return true;
      } catch {
        return false;
      }
    }
    function abort() {
      if (active !== capture) return;
      active = undefined;
      port.onmessage = null;
      stop();
    }
    port.onmessage = ({ data }) => {
      if (active !== capture || data?.turn !== turn) return;
      if (data.stopped) callbacks.onFlushed();
      else if (data.samples instanceof Float32Array) {
        const frame = encode(data.samples);
        if (frame.byteLength) callbacks.onFrame(frame);
      }
    };
    try {
      setTurn(turn);
      if (context.state !== 'running') {
        void context.resume().catch(() => {
          if (active === capture) callbacks.onFailure();
        });
      }
    } catch {
      close();
      return;
    }
    return { stop, abort };
  }

  function close() {
    if (closed) return;
    closed = true;
    active = undefined;
    source?.disconnect();
    node?.disconnect();
    node?.port.close();
    source = node = undefined;
    gate = undefined;
    if (!shared) void context.close().catch(() => {});
  }

  return { prepare, start, close };
}
