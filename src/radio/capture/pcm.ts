const outputRate = 24_000;

function createPcmEncoder(inputRate: number) {
  // Average overlapping input samples and carry fractional intervals across frames.
  let remaining = inputRate;
  let total = 0;
  return (samples: Float32Array) => {
    const pcm = new DataView(
      new ArrayBuffer(Math.ceil((samples.length * outputRate) / inputRate) * 2),
    );
    let offset = 0;
    for (const sample of samples) {
      let duration = outputRate;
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

export function createPcmCapture() {
  const Context = window.AudioContext;
  const Worklet = window.AudioWorkletNode;
  if (!Context || !Worklet) return;
  let context: AudioContext;
  try {
    context = new Context();
  } catch {
    return;
  }
  if (!context.audioWorklet) {
    void context.close().catch(() => {});
    return;
  }
  const module = context.audioWorklet
    .addModule(new URL('./pcm-worklet.js?no-inline', import.meta.url).href)
    .then(
      () => true,
      () => false,
    );
  void context.resume().catch(() => {});

  let node: AudioWorkletNode | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let closed = false;
  let nextTurn = 0;
  let active: (PcmCallbacks & { turn: number }) | undefined;

  // Don't stall the first hold on a slow worklet download. MediaRecorder
  // handles that call while the worklet finishes loading for the next one.
  async function prepare(stream: MediaStream) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 200);
    });
    await Promise.race([attach(stream), timeout]);
    clearTimeout(timer);
  }

  async function attach(stream: MediaStream) {
    try {
      if (!(await module) || closed) return close();
      const worklet = new Worklet(context, 'radio-pcm-capture', {
        channelCount: 1,
        channelCountMode: 'explicit',
      });
      node = worklet;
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
    if (!node || active) return;
    const port = node.port;
    const turn = ++nextTurn;
    const encode = createPcmEncoder(context.sampleRate);
    const capture = (active = { ...callbacks, turn });
    const stop = () => port.postMessage({ type: 'stop', turn });
    function abort() {
      if (active !== capture) return;
      active = undefined;
      port.onmessage = null;
      port.postMessage({ type: 'abort', turn });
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
      port.postMessage({ type: 'start', turn });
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
    void context.close().catch(() => {});
  }

  return { prepare, start, close };
}
