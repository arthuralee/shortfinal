import type { RealtimeSocket } from './providers/openai/request.ts';
export interface WorkerObjectNamespace {
  getByName(name: string): {
    fetch(request: Request): Promise<Response>;
  };
}

export interface RadioEnv {
  OPENAI_API_KEY?: string;
  RADIO_PLAYER_DAILY_LIMIT?: string;
  RADIO_GLOBAL_DAILY_LIMIT?: string;
  RADIO_PLAYER_CONCURRENCY?: string;
  RADIO_SPECULATIVE?: string;
  RADIO_LIVE_TRANSCRIPTION?: string;
  RADIO_REALTIME_VOICE?: string;
  RADIO_STREAM_PLAYBACK?: string;
  connectRealtime?(
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal,
  ): Promise<RealtimeSocket>;
  acceptRealtime?(start: (socket: RealtimeSocket) => void): Response;
  RADIO_PRICE_USD?: string;
  RADIO_BUDGET?: WorkerObjectNamespace;
  radioBudgetRequired?: boolean;
  waitForRadioRelease?: (release: Promise<void>) => void;
}

interface RateLimiter {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export interface PlaySessionBucket {
  head(
    key: string,
  ): Promise<{ etag: string; customMetadata?: Record<string, string> } | null>;
  put(
    key: string,
    body: string,
    options: {
      onlyIf: { etagMatches: string } | { etagDoesNotMatch: string };
      httpMetadata: { contentType: string; cacheControl: string };
      customMetadata: Record<string, string>;
    },
  ): Promise<{ etag: string } | null>;
}

export interface CloudflareEnv extends RadioEnv {
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  SHORTFINAL_PASSWORD?: string;
  SHORTFINAL_SESSION_SECRET?: string;
  PLAY_SESSIONS?: PlaySessionBucket;
  PLAY_SESSION_LIMIT?: RateLimiter;
  LOGIN_BUDGET?: WorkerObjectNamespace;
  LOGIN_RATE_LIMIT?: RateLimiter;
}
