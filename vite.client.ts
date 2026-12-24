import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { UserConfig } from 'vite';
import { discoverContent } from './vite.content.ts';

function buildIdentity() {
  const root = import.meta.dirname;
  let revision = process.env.CF_PAGES_COMMIT_SHA ?? process.env.GITHUB_SHA;
  try {
    revision = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {}
  const source = createHash('sha256');
  for (const file of readdirSync(resolve(root, 'src'), { recursive: true })
    .map(String)
    .filter((file) => /\.(?:ts|js)$/.test(file) && !file.includes('__tests__'))
    .sort()) {
    source.update(file + '\0');
    source.update(readFileSync(resolve(root, 'src', file)));
    source.update('\0');
  }
  source.update(readFileSync(resolve(root, 'package-lock.json')));
  return {
    revision: revision && /^[a-f0-9]{7,64}$/.test(revision) ? revision : null,
    source: source.digest('hex'),
  };
}

export const clientConfig = {
  appType: 'mpa',
  plugins: [discoverContent()],
  define: { __SHORT_FINAL_BUILD__: JSON.stringify(buildIdentity()) },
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
