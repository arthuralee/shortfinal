import { resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';
import {
  contentFiles,
  isContentKind,
  repositoryRoot,
} from './src/content/discovery/files.ts';

const prefix = '#content/';
// Vite's dev server treats "#" in a resolved module ID as a URL fragment.
const virtualPrefix = '\0short-final-content:';

// Keep filesystem discovery in Vite and Node. Deployed browsers and Workers
// receive ordinary static imports for the content available at build time.
export function discoverContent(root = repositoryRoot): Plugin {
  return {
    name: 'short-final-content',
    enforce: 'pre',
    async configResolved(config) {
      if (
        config.command === 'build' &&
        resolve(root) === resolve(repositoryRoot)
      )
        await import('./src/scenarios/missions.ts');
    },
    resolveId(id) {
      if (
        id === '#content/radio' ||
        (id.startsWith(prefix) && isContentKind(id.slice(prefix.length)))
      )
        return virtualPrefix + id.slice(prefix.length);
    },
    async load(id) {
      if (!id.startsWith(virtualPrefix)) return;
      const kind = id.slice(virtualPrefix.length);
      if (kind === 'radio') {
        const { missions } = await import('./src/scenarios/missions.ts');
        const { radioManifests } =
          await import('./src/content/radio-manifest.ts');
        const runtime = normalizePath(resolve(root, 'src/scenarios/radio.ts'));
        return (
          'import {radioRegistry} from ' +
          JSON.stringify(runtime) +
          '; export default radioRegistry(' +
          JSON.stringify(radioManifests(missions)) +
          ');'
        );
      }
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
