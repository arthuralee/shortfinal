import type { ReadbackPcm } from '../scheduling/readback-pcm.ts';
import { withRadioTempo } from './radio-tempo.ts';
import type { createVhfRadio } from './vhf.ts';

const sampleRate = 24000;
const blockBytes = (sampleRate * 2 * 160) / 1000;
const prebufferBytes = 2 * blockBytes;

export function canPlayPcm(pcm: ReadbackPcm) {
  return pcm.complete || pcm.received >= prebufferBytes;
}

export function pcmDuration(pcm: ReadbackPcm) {
  return pcm.bytes.byteLength / 2 / sampleRate;
}

export function feedPcm(
  context: AudioContext,
  pcm: ReadbackPcm,
  tempo: number,
  output: ReturnType<ReturnType<typeof createVhfRadio>['stream']>,
  pilot: boolean,
) {
  const data = new DataView(pcm.bytes.buffer);
  const levels = pilot ? { peak: 0 } : undefined;
  let offset = 0;
  let finished = false;

  function readBlock(length: number, buffers: AudioBuffer[]) {
    const buffer = context.createBuffer(1, length / 2, sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] = data.getInt16(offset + i * 2, true) / 32768;
    offset += length;
    const compressed = withRadioTempo(context, buffer, tempo, levels);
    if (!compressed) return;
    const voice = compressed.getChannelData(0);
    // A short fade removes clicks at independently time-compressed seams.
    const fade = Math.min(
      Math.round(sampleRate * 0.002),
      Math.floor(voice.length / 2),
    );
    for (let i = 0; i < fade; i++) {
      voice[i] *= i / fade;
      voice[voice.length - i - 1] *= i / fade;
    }
    buffers.push(compressed);
  }

  return () => {
    if (finished) return;
    const available = pcm.received - offset;
    if (!pcm.complete && output.needsBuffer() && available < prebufferBytes)
      return;
    const buffers: AudioBuffer[] = [];
    while (pcm.received - offset >= blockBytes) readBlock(blockBytes, buffers);
    if (pcm.complete && offset < pcm.received)
      readBlock(pcm.received - offset, buffers);
    output.append(buffers);
    if (pcm.complete) {
      output.finish();
      finished = true;
    }
  };
}
