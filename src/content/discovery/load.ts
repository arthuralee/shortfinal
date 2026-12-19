import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { contentFiles, repositoryRoot, type ContentKind } from './files.ts';

const require = createRequire(import.meta.url);

export function loadContent<T>(kind: ContentKind): T[] {
  return contentFiles(kind).map((file) => {
    const entry = require(resolve(repositoryRoot, file));
    return file.endsWith('.json') ? entry : entry.default;
  });
}
