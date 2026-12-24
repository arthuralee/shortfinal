import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { clientConfig } from '../vite.client.ts';
import { discoverContent } from '../vite.content.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const binaryTypes = {
  '.glb': 'model/gltf-binary',
  '.webm': 'audio/webm',
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const textTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

async function collectAssets(directory, prefix = '') {
  const assets = {};
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const path = join(directory, entry.name);
    const url = prefix + '/' + entry.name;
    if (entry.isDirectory()) {
      Object.assign(assets, await collectAssets(path, url));
      continue;
    }
    if (!entry.isFile()) continue;
    // Fleet binaries travel as static assets. Never base64 encode them into the Worker.
    if (url.startsWith('/models/equipment/') || url.startsWith('/models/liveries/') || url.startsWith('/models/previews/')) {
      continue;
    }
    const extension = extname(entry.name);
    if (binaryTypes[extension]) {
      assets[url] = { type: binaryTypes[extension], base64: await readFile(path, 'base64') };
    } else if (textTypes[extension]) {
      assets[url] = { type: textTypes[extension] + '; charset=utf-8', text: await readFile(path, 'utf8') };
    }
  }
  return assets;
}

const assetModule = 'virtual:short-final-assets';
const clientDir = await mkdtemp(join(root, 'node_modules/.shortfinal-client-'));
try {
  await build({
    ...clientConfig,
    root,
    configFile: false,
    build: { ...clientConfig.build, outDir: clientDir, reportCompressedSize: false },
  });

  await build({
    root,
    configFile: false,
    publicDir: false,
    plugins: [discoverContent(), {
      name: 'short-final-embedded-assets',
      resolveId(id) {
        if (id === assetModule) return '\0' + id;
      },
      async load(id) {
        if (id !== '\0' + assetModule) return;
        const assets = await collectAssets(clientDir);
        return 'export default ' + JSON.stringify(assets);
      },
    }],
    build: {
      outDir: dist,
      target: 'es2022',
      minify: false,
      reportCompressedSize: false,
      lib: {
        entry: join(root, 'src/server/sites.ts'),
        formats: ['es'],
        fileName: () => 'server/index.js',
      },
    },
  });
  for (const kind of ['equipment','liveries','previews']) {
    await cp(join(clientDir,'models',kind),join(dist,'client/models',kind),{recursive:true});
  }
} finally {
  await rm(clientDir, { recursive: true, force: true });
}

try {
  const manifest = await readFile(join(root, '.openai/hosting.json'));
  await mkdir(join(dist, '.openai'), { recursive: true });
  await writeFile(join(dist, '.openai/hosting.json'), manifest);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
