import { numericUsage, radioFailure, responseUsage } from '../http.ts';
import type { RadioMetric } from '../types.ts';

// Support UTF-8/network frame splits; only a done event is authoritative.
export async function readTowerTranscript(
  response: Response,
  onPartial?: (text: string) => void,
  onUsage?: (usage: unknown) => void,
): Promise<string> {
  if (!response.headers.get('content-type')?.includes('text/event-stream'))
    return (await response.json()).text;
  if (!response.body) throw new Error('No transcript stream');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    partial = '',
    bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('No finalized transcript');
      bytes += value.byteLength;
      if (bytes > 64_000) throw new Error('Transcript stream overflow');
      buffer += decoder.decode(value, { stream: true });
      for (let m; (m = /\r?\n\r?\n/.exec(buffer));) {
        const frame = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const data = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        if (!data || data === '[DONE]') continue;
        const e = JSON.parse(data);
        if (e.type === 'transcript.text.done') {
          if (typeof e.text !== 'string' || e.text.length > 600)
            throw new Error('Invalid final transcript');
          if (e.radioUsage !== undefined) onUsage?.(e.radioUsage);
          return e.text;
        }
        if (e.type === 'error') throw new Error('Transcription stream failed');
        if (e.type === 'transcript.text.delta' && typeof e.delta === 'string') {
          partial += e.delta;
          if (partial.length > 600)
            throw new Error('Invalid partial transcript');
          onPartial?.(partial);
        }
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

interface TranscriptionUpload {
  blob: Blob;
  signal: AbortSignal;
  scenario: string;
  roster?: string;
  micSeconds?: number;
  onPartial(text: string): void;
}

export function createTowerTranscription(api: string, onMetric?: RadioMetric) {
  let metricEpoch = 0;
  return {
    resetMetrics: () => metricEpoch++,
    async send({
      blob,
      signal,
      scenario,
      roster,
      micSeconds,
      onPartial,
    }: TranscriptionUpload): Promise<
      { text: string } | { failure: string } | undefined
    > {
      const epoch = metricEpoch;
      let usage: Record<string, number> = {};
      onMetric?.('radio_request');
      try {
        const response = await fetch(api + '/transcribe', {
          method: 'POST',
          headers: {
            'Content-Type': blob.type,
            Accept: 'text/event-stream, application/json',
            'X-Short-Final-Scenario': scenario,
            ...(roster && { 'X-Short-Final-Roster': roster }),
          },
          body: blob,
          signal,
        });
        if (epoch === metricEpoch) onMetric?.('radio_response');
        usage = responseUsage(response.headers);
        if (signal.aborted) return;
        if (!response.ok) return { failure: await radioFailure(response) };
        const transcript = await readTowerTranscript(
          response,
          onPartial,
          (reported) => {
            const final = numericUsage(reported);
            if (final.estimatedUsd !== undefined) delete usage.unpricedAttempts;
            Object.assign(usage, final);
          },
        );
        const text =
          typeof transcript === 'string' && transcript.length <= 600
            ? transcript.trim()
            : '';
        return { text };
      } finally {
        if (epoch === metricEpoch) {
          if (usage.micSeconds === undefined && micSeconds !== undefined)
            usage.micSeconds = micSeconds;
          for (const [name, amount] of Object.entries(usage))
            onMetric?.(name, amount);
        }
      }
    },
  };
}
