// Time-compress as overlapping chunks of the original PCM at the original
// sample rate. Match each seam to a nearby waveform before cross-fading.
export const DEFAULT_RADIO_TEMPO = 1.4;
const pilotTempo = 1.35;

export function pilotRadioTempo(id?: string) {
  if (!id) return pilotTempo;
  // Keep the pace stable for each callsign, within 0.05× of the baseline.
  let bucket = 0;
  for (const character of id)
    bucket = (31 * bucket + character.charCodeAt(0)) % 11;
  return (pilotTempo * 100 + bucket - 5) / 100;
}

// A quiet PCM block must use the same speech reference as the preceding words.
interface PilotLevels {
  peak: number;
}

function measureBlocks(
  channels: Float32Array[],
  block: number,
  pilot?: PilotLevels,
) {
  const frames = channels[0].length;
  const levels = new Float32Array(Math.ceil(frames / block));
  let overallPeak = pilot?.peak ?? 0;
  for (const data of channels) {
    for (let k = 0; k < levels.length; k++) {
      const end = Math.min(frames, (k + 1) * block);
      const start = k * block;
      let peak = 0,
        power = 0;
      for (let n = start; n < end; n++) {
        peak = Math.max(peak, Math.abs(data[n]));
        if (pilot) power += data[n] * data[n];
      }
      overallPeak = Math.max(overallPeak, peak);
      // A noise spike shouldn't keep a whole gap alive. Retain quiet consonants.
      const level = pilot
        ? Math.max(peak / 3, 1.6 * Math.sqrt(power / (end - start)))
        : peak;
      levels[k] = Math.max(levels[k], level);
    }
  }
  if (pilot) pilot.peak = overallPeak;
  const cutoff = Math.min(0.004, overallPeak * 0.012);
  return { levels, cutoff };
}

// Strip near-silent padding around the speech and shorten interior gaps.
// Keep a small amount on both sides of audible consonants and vowels.
export function tightenRadioPauses(
  channels: Float32Array[],
  hz: number,
  pilot?: PilotLevels,
) {
  if (!channels.length || !channels[0].length) return channels;
  const frames = channels[0].length,
    block = Math.max(1, Math.round(hz * 0.01));
  const minPause = Math.round(hz * 0.09),
    edge = Math.round(hz * 0.025),
    boundary = Math.round(hz * 0.018);
  const { levels, cutoff } = measureBlocks(channels, block, pilot);
  if (cutoff <= 0) return channels;
  let audible = false,
    quietAt = -1,
    removed = 0;
  const cuts: [number, number][] = [];
  function cut(from: number, to: number) {
    if (to > from) {
      cuts.push([from, to]);
      removed += to - from;
    }
  }
  for (let k = 0; k < levels.length; k++) {
    const pos = k * block;
    if (levels[k] < cutoff) {
      if (audible && quietAt < 0) quietAt = pos;
      continue;
    }
    if (!audible) cut(0, pos - boundary);
    if (quietAt >= 0 && pos - quietAt >= minPause)
      cut(quietAt + edge, pos - edge);
    audible = true;
    quietAt = -1;
  }
  if (audible && quietAt >= 0) cut(quietAt + boundary, frames);
  if (!audible && pilot) return [];
  if (!cuts.length) return channels;
  return channels.map((data) => {
    const out = new Float32Array(frames - removed);
    let src = 0,
      dst = 0;
    for (const [a, b] of cuts) {
      out.set(data.subarray(src, a), dst);
      dst += a - src;
      src = b;
    }
    out.set(data.subarray(src), dst);
    return out;
  });
}

export function compressSpeech(
  channels: Float32Array[],
  hz: number,
  tempo: number,
) {
  if (!Number.isFinite(tempo) || tempo <= 1 || !channels.length)
    return channels;
  const count = channels[0].length,
    frames = Math.round(count / tempo);
  const seam = Math.round(hz * 0.014),
    hop = Math.round(hz * 0.022);
  if (frames <= hop + seam || seam < 2) return channels;
  const window = hop + seam,
    radius = Math.round(hz * 0.01),
    stride = Math.max(1, Math.round(hz / 12000));
  const out = channels.map((c) => {
    const dst = new Float32Array(frames);
    dst.set(c.subarray(0, window));
    return dst;
  });
  const reference = out[0],
    source = channels[0];
  for (let pos = hop; pos < frames; pos += hop) {
    const len = Math.min(frames - pos, window),
      overlap = Math.min(seam, len),
      max = count - len;
    const nominal = Math.min(max, Math.round(pos * tempo));
    let refEnergy = 0;
    for (let j = 0; j < overlap; j += stride)
      refEnergy += reference[pos + j] ** 2;
    let best = nominal;
    if (refEnergy > 1e-7) {
      let score = -Infinity;
      function probe(offset: number) {
        let dot = 0,
          energy = 0;
        for (let j = 0; j < overlap; j += stride) {
          const a = reference[pos + j],
            b = source[offset + j];
          dot += a * b;
          energy += b * b;
        }
        if (energy <= 1e-7) return;
        const q =
          dot / Math.sqrt(energy * refEnergy) -
          (0.035 * Math.abs(offset - nominal)) / radius;
        if (q > score) {
          score = q;
          best = offset;
        }
      }
      const low = Math.max(0, nominal - radius),
        high = Math.min(max, nominal + radius);
      const coarse = stride * 3;
      probe(nominal);
      for (let o = low; o <= high; o += coarse) probe(o);
      const seed = best;
      for (
        let o = Math.max(low, seed - coarse);
        o <= Math.min(high, seed + coarse);
        o++
      )
        probe(o);
    }
    for (let ch = 0; ch < out.length; ch++) {
      const dst = out[ch],
        src = channels[ch];
      for (let j = 0; j < overlap; j++) {
        const mix = (j + 1) / (overlap + 1);
        dst[pos + j] = dst[pos + j] * (1 - mix) + src[best + j] * mix;
      }
      for (let j = overlap; j < len; j++) dst[pos + j] = src[best + j];
    }
  }
  return out;
}
export function withRadioTempo(
  context: AudioContext,
  buffer: AudioBuffer,
  tempo: number,
  pilot?: PilotLevels,
) {
  if (!buffer.numberOfChannels || !buffer.length) return buffer;
  const pcm = Array.from({ length: buffer.numberOfChannels }, (_, ch) =>
    buffer.getChannelData(ch),
  );
  const compact = tightenRadioPauses(pcm, buffer.sampleRate, pilot);
  if (!compact.length) return null;
  const faster = compressSpeech(compact, buffer.sampleRate, tempo);
  if (faster === pcm) return buffer;
  const next = context.createBuffer(
    faster.length,
    faster[0].length,
    buffer.sampleRate,
  );
  for (let ch = 0; ch < faster.length; ch++)
    next.getChannelData(ch).set(faster[ch]);
  return next;
}
