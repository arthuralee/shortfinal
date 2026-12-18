import { resolve } from 'node:path';
import type { UserConfig } from 'vite';

export const clientConfig = {
  appType: 'mpa',
  build: {
    rolldownOptions: {
      input: {
        game: resolve(import.meta.dirname, 'index.html'),
        debug: resolve(import.meta.dirname, 'debug/index.html'),
        radioCheck: resolve(import.meta.dirname, 'radio-check.html'),
      },
    },
  },
} satisfies UserConfig;
