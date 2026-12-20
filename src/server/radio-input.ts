export async function readLimited(request: Request | Response, max: number) {
  const n = Number(request.headers.get('content-length'));
  if (n > max || !request.body) throw new Error('Invalid input');
  const r = request.body.getReader(),
    d = new TextDecoder();
  let size = 0,
    out = '';
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await r.cancel();
        throw new Error('Invalid input');
      }
      out += d.decode(value, { stream: true });
    }
  } finally {
    r.releaseLock();
  }
  return out + d.decode();
}

export interface RadioUpload {
  blob: Blob;
  filename: string;
}

export async function readRadioUpload(
  req: Request,
): Promise<RadioUpload | { code: string; status: number }> {
  const type = req.headers.get('content-type')?.split(';')[0];
  if (type !== 'audio/webm' && type !== 'audio/mp4')
    return { code: 'unsupported_audio', status: 415 };
  const cap = 768000;
  if (Number(req.headers.get('content-length')) > cap)
    return { code: 'audio_too_large', status: 413 };
  if (!req.body) return { code: 'empty_audio', status: 400 };
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const reader = req.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel();
        return { code: 'audio_too_large', status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const blob = new Blob(chunks, { type });
  const signature = [...new Uint8Array(await blob.slice(0, 8).arrayBuffer())];
  if (
    size < 16 ||
    !(type === 'audio/webm'
      ? signature.slice(0, 4).join(',') === '26,69,223,163'
      : signature.slice(4, 8).join(',') === '102,116,121,112')
  )
    return { code: 'invalid_audio', status: 400 };
  return {
    blob,
    filename: type === 'audio/webm' ? 'transmission.webm' : 'transmission.mp4',
  };
}
