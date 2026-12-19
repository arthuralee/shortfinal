import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(
  new URL('../../../', import.meta.url),
);

const patterns = {
  airports: 'src/airports/*/airport.ts',
  scenarios: 'src/airports/*/scenarios/*.scenario.ts',
  scenery: 'src/airports/*/scenery/index.ts',
  plans: 'src/airports/*/scenery/plan.ts',
  aircraft: 'src/aircraft/*.json',
} as const;

export type ContentKind = keyof typeof patterns;

export function isContentKind(name: string): name is ContentKind {
  return Object.hasOwn(patterns, name);
}

export function contentFiles(kind: ContentKind, root = repositoryRoot) {
  return globSync(patterns[kind], { cwd: root }).sort();
}
