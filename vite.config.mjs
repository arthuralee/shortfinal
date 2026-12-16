import { cloudflare } from '@cloudflare/vite-plugin';

export default {
  plugins: [cloudflare()],
  appType: 'custom',
  publicDir: 'public-assets',
  build: { outDir: 'dist-cloudflare' },
};
