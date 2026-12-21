class RadioPcmCapture extends AudioWorkletProcessor {
  samples = new Float32Array(Math.ceil(sampleRate * 0.04));
  size = 0;
  turn = null;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data.type === 'start') {
        this.turn = data.turn;
        this.size = 0;
      } else if (data.turn === this.turn) {
        if (data.type === 'stop') {
          this.flush();
          this.port.postMessage({ turn: this.turn, stopped: true });
        }
        this.turn = null;
        this.size = 0;
      }
    };
  }

  flush() {
    if (!this.size) return;
    const samples = this.samples.slice(0, this.size);
    this.port.postMessage({ turn: this.turn, samples }, [samples.buffer]);
    this.size = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (this.turn === null || !channel) return true;
    for (const sample of channel) {
      this.samples[this.size++] = sample;
      if (this.size === this.samples.length) this.flush();
    }
    return true;
  }
}

registerProcessor('radio-pcm-capture', RadioPcmCapture);
