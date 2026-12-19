import { resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';
import {
  contentFiles,
  isContentKind,
  repositoryRoot,
} from './src/content/discovery/files.ts';

const prefix = '#content/';

// Keep filesystem discovery in Vite and Node. Deployed browsers and Workers
// receive ordinary static imports for the content available at build time.
export function discoverContent(root = repositoryRoot): Plugin {
  return {
    name: 'short-final-content',
    enforce: 'pre',
    resolveId(id) {
      if (id.startsWith(prefix) && isContentKind(id.slice(prefix.length)))
        return '\0' + id;
    },
    load(id) {
      if (!id.startsWith('\0' + prefix)) return;
      const kind = id.slice(prefix.length + 1);
      if (!isContentKind(kind)) return;
      const entries = contentFiles(kind, root).map((file, index) => {
        const path = normalizePath(resolve(root, file));
        this.addWatchFile(path);
        return `import entry${index} from ${JSON.stringify(path)};`;
      });
      const values = entries.map((_, index) => `entry${index}`);
      return `${entries.join('\n')}\nexport default [${values.join(', ')}];`;
    },
  };
}
