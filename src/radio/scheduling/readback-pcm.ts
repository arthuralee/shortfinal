const maxPcmBytes = 719956;

export interface ReadbackPcm {
  bytes: Uint8Array<ArrayBuffer>;
  received: number;
  complete: boolean;
}

export async function readReadbackPcm(
  response: Response,
  signal: AbortSignal,
  onProgress: (pcm: ReadbackPcm) => void,
) {
  const header = response.headers.get('X-PCM-Bytes') ?? '';
  const size = Number(header);
  const body = response.body;
  if (
    !body ||
    !/^\d+$/.test(header) ||
    !size ||
    size > maxPcmBytes ||
    size % 2
  ) {
    void body?.cancel().catch(() => {});
    return;
  }

  const pcm: ReadbackPcm = {
    bytes: new Uint8Array(size),
    received: 0,
    complete: false,
  };
  const reader = body.getReader();
  const abort = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', abort, { once: true });
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (signal.aborted) return;
      if (done) {
        if (pcm.received !== size) return;
        pcm.complete = true;
        return pcm;
      }
      if (value.byteLength > size - pcm.received) return;
      pcm.bytes.set(value, pcm.received);
      pcm.received += value.byteLength;
      onProgress(pcm);
    }
  } finally {
    signal.removeEventListener('abort', abort);
    if (!pcm.complete) abort();
    reader.releaseLock();
  }
}
