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
      if (id.startsWith(prefix)) {
        const key = id.slice(prefix.length);
        if (
          isContentKind(key) ||
          ['radio', 'menu'].includes(key) ||
          /^(shift|timing)\/\d+$/.test(key)
        )
          return virtualPrefix + key;
      }
    },
    async load(id) {
      if (!id.startsWith(virtualPrefix)) return;
      const kind = id.slice(virtualPrefix.length);
      if (
        kind === 'menu' ||
        kind.startsWith('shift/') ||
        kind.startsWith('timing/')
      ) {
        const { missions } = await import('./src/scenarios/missions.ts');
        const { menuEntry, scenarioData, timetable } =
          await import('./src/content/compile-menu.ts');
        const scenarios = [...missions.values()];
        const path = (file: string) =>
          JSON.stringify(normalizePath(resolve(root, file)));
        const { default: airports } =
          await import('./src/content/discovery/airports.ts');
        const { default: scenery } =
          await import('./src/content/discovery/scenery.ts');
        const files = contentFiles('airports', root);
        const scenes = contentFiles('scenery', root);
        if (kind === 'menu') {
          const entries = scenarios.map((m, i) => {
            const scene = scenery.findIndex(
              (v) => v.airport.code === m.airport.code,
            );
            const loader = (url: string) =>
              '()=>import(' + url + ').then(m=>m.default)';
            const timing = m.recordedSchedule
              ? ',timing:' + loader(JSON.stringify('#content/timing/' + i))
              : '';
            const art =
              scene < 0 ? '' : ',scenery:' + loader(path(scenes[scene]!));
            return (
              '{...' +
              JSON.stringify(menuEntry(m)) +
              ',load:' +
              loader(JSON.stringify('#content/shift/' + i)) +
              timing +
              art +
              '}'
            );
          });
          return 'export default [' + entries.join(',') + ']';
        }
        const m = scenarios[Number(kind.split('/')[1])]!;
        if (kind.startsWith('timing/'))
          return 'export default ' + JSON.stringify(timetable(m));
        const airport = path(
          files[airports.findIndex((a) => a.code === m.airport.code)]!,
        );
        return (
          'import airport from ' +
          airport +
          ';export default {...' +
          JSON.stringify(scenarioData(m)) +
          ',airport}'
        );
      }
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
