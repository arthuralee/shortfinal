import { wavPcm } from './providers/openai/wav.ts';

// Release audio only once the full provider transcript passed validation.
// The client can play the first verified frames while the rest are in transit.
export function readbackResponse(
  audio: Uint8Array<ArrayBuffer>,
  headers: Record<string, string>,
  accept: string | null,
  stream: boolean,
) {
  const pcmRequested =
    stream && accept?.split(',').some((type) => type.trim() === 'audio/pcm');
  if (!pcmRequested)
    return new Response(audio, {
      headers: { ...headers, 'Content-Type': 'audio/wav' },
    });
  const pcm = wavPcm(audio);
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = pcm.subarray(offset, offset + 16384);
      controller.enqueue(chunk);
      offset += chunk.length;
      if (offset === pcm.length) controller.close();
    },
  });
  return new Response(body, {
    headers: {
      ...headers,
      'Content-Type': 'audio/pcm',
      'X-PCM-Bytes': String(pcm.length),
      'X-Accel-Buffering': 'no',
    },
  });
}
