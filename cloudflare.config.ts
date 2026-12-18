import { bindings, defineConfig } from 'cf/config';

const team = process.env.CF_ACCESS_TEAM_DOMAIN;
const audience = process.env.CF_ACCESS_AUD;
const access =
  team && audience
    ? { team, audience }
    : {
        team: 'arthurcorp.cloudflareaccess.com',
        audience:
          '2b532819bea80d70947ceb35cbbbece8da6cc54172308203af86b01ee990ad02',
      };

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
      CF_ACCESS_TEAM_DOMAIN: bindings.text(access.team),
      CF_ACCESS_AUD: bindings.text(access.audience),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      traces: { enabled: true, headSamplingRate: 0.1 },
    },
  },
});
