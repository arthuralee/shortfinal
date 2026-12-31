import { numericUsage } from '../http.ts';
import type { RadioMetric } from '../types.ts';

interface LiveCallbacks {
  onPartial(text: string): void;
  onCommit(at: number): void;
  onFinal(text: string): void;
  onFailure(code?: string): void;
}

const connecting = 0;
const opened = 1;
const maxBufferedPcm = 96_000;
const commitMessage = JSON.stringify({ type: 'commit' });
// A manual commit needs at least 100 ms of 24 kHz PCM16.
export const minLivePcmBytes = 4800;
const fallbackCodes = new Set([
  'empty_transcription',
  'live_unavailable',
  'worker_runtime_unsupported',
  'provider_upgrade_failed',
  'provider_disconnected',
  'provider_connection_failed',
  'provider_dns_failed',
  'provider_tls_failed',
  'provider_timeout',
]);

export function canUploadAfterLiveFailure(code: string) {
  return fallbackCodes.has(code);
}

export function createLiveTranscription(api: string, onMetric?: RadioMetric) {
  let warmSocket: WebSocket | undefined;

  function warm() {
    if (warmSocket && warmSocket.readyState <= opened) return;
    try {
      const url = new URL(api + '/live', window.location.href);
      if (url.origin !== window.location.origin) return;
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      warmSocket = new window.WebSocket(url);
    } catch {
      warmSocket = undefined;
    }
  }

  function close() {
    warmSocket?.close();
    warmSocket = undefined;
  }

  function start(
    { scenario, roster }: { scenario: string; roster?: string },
    callbacks: LiveCallbacks,
  ) {
    warm();
    const socket = warmSocket;
    warmSocket = undefined;
    if (!socket) return;
    let closed = false;
    let buffered = 0;
    let committed = false;
    const startMessage = JSON.stringify({ type: 'start', scenario, roster });
    const pending: (string | ArrayBuffer)[] = [startMessage];

    function end() {
      if (closed) return;
      closed = true;
      pending.length = 0;
      socket?.removeEventListener('open', flush);
      socket?.removeEventListener('close', disconnect);
      socket?.removeEventListener('error', disconnect);
      socket?.removeEventListener('message', receive);
      socket?.close();
    }

    function disconnect() {
      end();
      callbacks.onFailure();
    }

    function flush() {
      if (!socket || closed || socket.readyState === connecting) return;
      if (socket.readyState !== opened) return disconnect();
      try {
        for (const message of pending) {
          socket.send(message);
          if (message === startMessage) onMetric?.('radio_request');
          if (message === commitMessage) {
            committed = true;
            callbacks.onCommit(performance.now());
          }
        }
        pending.length = 0;
        buffered = 0;
      } catch {
        disconnect();
      }
    }

    function receive({ data }: MessageEvent) {
      if (closed || typeof data !== 'string' || data.length > 4096) return;
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        return disconnect();
      }
      if (event?.type === 'partial' && validText(event.text)) {
        callbacks.onPartial(event.text);
      } else if (
        event?.type === 'final' &&
        committed &&
        validText(event.text)
      ) {
        end();
        reportUsage(event.usage);
        // Live recognition can split one spoken "niner" into "nine niner".
        // Recheck the recording instead of dropping a potentially real digit.
        if (/\b(?:nine|9)[\s-]+(?:niner|nineer)\b/i.test(event.text))
          return callbacks.onFailure();
        callbacks.onFinal(event.text.trim());
      } else if (event?.type === 'error' && typeof event.code === 'string') {
        end();
        reportUsage(event.usage);
        callbacks.onFailure(event.code);
      }
    }

    function reportUsage(usage: unknown) {
      onMetric?.('radio_response');
      for (const [name, amount] of Object.entries(numericUsage(usage)))
        onMetric?.(name, amount);
    }

    socket.addEventListener('open', flush);
    socket.addEventListener('close', disconnect);
    socket.addEventListener('error', disconnect);
    socket.addEventListener('message', receive);
    return {
      begin: flush,
      append(frame: ArrayBuffer) {
        if (closed) return;
        buffered += frame.byteLength;
        if (buffered + socket.bufferedAmount > maxBufferedPcm)
          return disconnect();
        pending.push(frame);
        flush();
      },
      commit() {
        if (closed) return;
        pending.push(commitMessage);
        flush();
      },
      close: end,
    };
  }

  return { warm, close, start };
}

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 600;
}
