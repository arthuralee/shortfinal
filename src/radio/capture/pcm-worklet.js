class RadioPcmCapture extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'turn', defaultValue: 0, automationRate: 'k-rate' }];
  }

  samples = new Float32Array(Math.ceil(sampleRate * 0.04));
  size = 0;
  turn = 0;

  flush() {
    if (!this.size) return;
    const samples = this.samples.slice(0, this.size);
    this.port.postMessage({ turn: this.turn, samples }, [samples.buffer]);
    this.size = 0;
  }

  process(inputs, _outputs, parameters) {
    const turn = parameters.turn[0];
    if (turn !== this.turn) {
      if (this.turn) {
        this.flush();
        this.port.postMessage({ turn: this.turn, stopped: true });
      }
      this.turn = turn;
    }
    const channel = inputs[0]?.[0];
    if (!turn || !channel) return true;
    for (const sample of channel) {
      this.samples[this.size++] = sample;
      if (this.size === this.samples.length) this.flush();
    }
    return true;
  }
}

registerProcessor('radio-pcm-capture', RadioPcmCapture);
