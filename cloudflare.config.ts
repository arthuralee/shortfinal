import { bindings, defineConfig } from 'cf/config';

const team = process.env.CF_ACCESS_TEAM_DOMAIN;
const audience = process.env.CF_ACCESS_AUD;

export default defineConfig({
  worker: {
    name: 'shortfinal',
    entrypoint: './src/server/cloudflare.ts',
    compatibilityDate: '2026-12-16',
    workersDev: true,
    previewUrls: false,
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
      ...(team && audience
        ? {
            CF_ACCESS_TEAM_DOMAIN: bindings.text(team),
            CF_ACCESS_AUD: bindings.text(audience),
          }
        : {}),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 0.1 },
    },
  },
});
