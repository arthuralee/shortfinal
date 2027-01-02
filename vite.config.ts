import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { clientConfig } from './vite.client.ts';

export default defineConfig({
  appType: clientConfig.appType,
  define: { ...clientConfig.define, __SHORT_FINAL_HOSTED__: true },
  plugins: [...clientConfig.plugins, cloudflare()],
  build: { outDir: 'dist-cloudflare' },
  environments: { client: { build: clientConfig.build } },
});
