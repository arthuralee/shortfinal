export function wav(parts: Uint8Array[], total: number) {
  const b = new Uint8Array(44 + total),
    d = new DataView(b.buffer);
  for (const [i, s] of [
    [0, 'RIFF'],
    [8, 'WAVE'],
    [12, 'fmt '],
    [36, 'data'],
  ] as const)
    for (let j = 0; j < 4; j++) b[i + j] = s.charCodeAt(j);
  d.setUint32(4, 36 + total, true);
  d.setUint32(16, 16, true);
  d.setUint16(20, 1, true);
  d.setUint16(22, 1, true);
  d.setUint32(24, 24000, true);
  d.setUint32(28, 48000, true);
  d.setUint16(32, 2, true);
  d.setUint16(34, 16, true);
  d.setUint32(40, total, true);
  let o = 44;
  for (const p of parts) {
    b.set(p, o);
    o += p.length;
  }
  return b;
}
// OpenAI may return streaming WAV length placeholders even for buffered audio.
export function wavPcm(bytes: Uint8Array) {
  const is = (i: number, s: string) =>
    [...s].every((c, j) => bytes[i + j] === c.charCodeAt(0));
  if (
    bytes.length < 46 ||
    bytes.length > 720000 ||
    !is(0, 'RIFF') ||
    !is(8, 'WAVE')
  )
    throw new Error('Invalid WAV');
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format = false;
  for (let i = 12; i + 8 <= bytes.length;) {
    const size = d.getUint32(i + 4, true),
      start = i + 8;
    if (is(i, 'data')) {
      const count = size === 0xffffffff ? bytes.length - start : size;
      if (!format || !count || count % 2 || count > bytes.length - start)
        throw new Error('Invalid PCM');
      return bytes.subarray(start, start + count);
    }
    if (size > bytes.length - start) break;
    if (is(i, 'fmt ') && size >= 16) {
      format =
        d.getUint16(start, true) === 1 &&
        d.getUint16(start + 2, true) === 1 &&
        d.getUint32(start + 4, true) === 24000 &&
        d.getUint16(start + 14, true) === 16;
    }
    i = start + size + (size % 2);
  }
  throw new Error('Missing PCM');
}
