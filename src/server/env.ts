import type { RealtimeSocket } from './providers/openai/request.ts';
export interface BudgetNamespace {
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
  RADIO_BUDGET?: BudgetNamespace;
  radioBudgetRequired?: boolean;
  waitForRadioRelease?: (release: Promise<void>) => void;
}

export interface CloudflareEnv extends RadioEnv {
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  SHORTFINAL_PASSWORD?: string;
  SHORTFINAL_SESSION_SECRET?: string;
  LOGIN_BUDGET?: BudgetNamespace;
  LOGIN_RATE_LIMIT?: {
    limit(input: { key: string }): Promise<{ success: boolean }>;
  };
}
