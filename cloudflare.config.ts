import { playSessionBucket } from './src/session/play-snapshot.ts';
import { bindings, defineConfig, exports as workerExports } from 'cf/config';

const workerName = 'shortfinal';
const radioSetting = (name: string) => {
  const value = process.env[name];
  return value === undefined ? undefined : bindings.text(value);
};

export default defineConfig({
  worker: {
    name: workerName,
    entrypoint: './src/server/cloudflare.ts',
    compatibilityDate: '2026-12-16',
    workersDev: true,
    previewUrls: false,
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
      PLAY_SESSION_LIMIT: bindings.rateLimit({
        namespace: '1904616072',
        simple: { limit: 20, period: 60 },
      }),
      PLAY_SESSIONS: bindings.r2({ name: playSessionBucket }),
      LOGIN_RATE_LIMIT: bindings.rateLimit({
        namespace: '1904616071',
        simple: { limit: 8, period: 60 },
      }),
      LOGIN_BUDGET: bindings.durableObject({
        worker: workerName,
        exportName: 'LoginBudget',
      }),
      RADIO_BUDGET: bindings.durableObject({
        worker: workerName,
        exportName: 'RadioBudget',
      }),
      RADIO_PLAYER_DAILY_LIMIT: radioSetting('RADIO_PLAYER_DAILY_LIMIT'),
      RADIO_GLOBAL_DAILY_LIMIT: radioSetting('RADIO_GLOBAL_DAILY_LIMIT'),
      RADIO_PLAYER_CONCURRENCY: radioSetting('RADIO_PLAYER_CONCURRENCY'),
      RADIO_SPECULATIVE: radioSetting('RADIO_SPECULATIVE'),
      RADIO_LIVE_TRANSCRIPTION: radioSetting('RADIO_LIVE_TRANSCRIPTION'),
      RADIO_REALTIME_VOICE: radioSetting('RADIO_REALTIME_VOICE'),
      RADIO_STREAM_PLAYBACK: radioSetting('RADIO_STREAM_PLAYBACK'),
      RADIO_PRICE_USD: radioSetting('RADIO_PRICE_USD'),
    },
    exports: {
      PlaySessions: workerExports.durableObject({ storage: 'sqlite' }),
      LoginBudget: workerExports.durableObject({ storage: 'sqlite' }),
      RadioBudget: workerExports.durableObject({ storage: 'sqlite' }),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 0.1 },
    },
  },
});
