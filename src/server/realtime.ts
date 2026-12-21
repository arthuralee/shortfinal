import type { RadioEnv } from './env.ts';
import type { RealtimeSocket } from './providers/openai/request.ts';

type WorkerSocket = RealtimeSocket & { accept(): void };
declare const WebSocketPair: new () => { 0: WorkerSocket; 1: WorkerSocket };

export function radioFeatures(env: RadioEnv) {
  const worker = typeof WebSocketPair !== 'undefined';
  const available = worker || !!env.connectRealtime;
  const liveTranscription =
    available && env.RADIO_LIVE_TRANSCRIPTION !== 'false';
  return {
    liveTranscription,
    realtimeVoice: available && env.RADIO_REALTIME_VOICE !== 'false',
    speculative:
      env.RADIO_SPECULATIVE === undefined
        ? liveTranscription
        : env.RADIO_SPECULATIVE === 'true',
    streamPlayback: env.RADIO_STREAM_PLAYBACK !== 'false',
  };
}

export function acceptLiveMic(
  env: RadioEnv,
  start: (socket: RealtimeSocket) => void,
): Response {
  if (env.acceptRealtime) return env.acceptRealtime(start);
  if (typeof WebSocketPair === 'undefined')
    return new Response(null, { status: 501 });
  const { 0: browser, 1: server } = new WebSocketPair();
  server.binaryType = 'arraybuffer';
  server.accept();
  start(server);
  const init: ResponseInit & { webSocket: RealtimeSocket } = {
    status: 101,
    webSocket: browser,
  };
  return new Response(null, init);
}
