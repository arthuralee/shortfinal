import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';
import { clientConfig } from '../../../../vite.client.ts';
import { discoverContent } from '../../../../vite.content.ts';
import { contentFiles } from '../files.ts';

const options = {
  configFile: false,
  publicDir: false,
  logLevel: 'silent',
} as const;
function chunksOf(result) {
  return [result]
    .flat()
    .flatMap((r) => r.output)
    .filter((entry) => entry.type === 'chunk');
}

test('the shipping menu has no static route to the simulator, 3D library, scenario payloads or airport definitions', async () => {
  const chunks = chunksOf(
    await build({
      ...options,
      ...clientConfig,
      build: { ...clientConfig.build, write: false },
    }),
  );
  const menu = chunks.find((c) => c.isEntry && c.name === 'game');
  assert(menu);
  const eager = new Set<typeof menu>();
  function visit(chunk) {
    if (eager.has(chunk)) return;
    eager.add(chunk);
    for (const id of chunk.imports)
      visit(chunks.find((c) => c.fileName === id));
  }
  visit(menu);
  const modules = [...eager].flatMap((c) => c.moduleIds);
  assert(modules.some((id) => id.endsWith('/src/main.ts')));
  assert.deepEqual(
    modules.filter((id) =>
      /\/src\/(airports\/[^/]*\/|scenarios\/missions\.ts|simulation\/tower\.ts)|\/node_modules\/three\/|short-final-content:shift\//.test(
        id,
      ),
    ),
    [],
  );
  const payloads = chunks.filter((c) =>
    c.moduleIds.some((id) => id.includes('short-final-content:shift/')),
  );
  assert.equal(payloads.length, contentFiles('scenarios').length);
});

test('the Worker bundles approved radio data without playable schedules, geometry or aircraft assets', async () => {
  const chunks = chunksOf(
    await build({
      ...options,
      plugins: [discoverContent()],
      build: {
        write: false,
        lib: { entry: 'src/server/cloudflare.ts', formats: ['es'] },
      },
    }),
  );
  const modules = chunks.flatMap((c) => c.moduleIds);
  assert(modules.some((id) => id.endsWith('short-final-content:radio')));
  assert.deepEqual(
    modules.filter((id) =>
      /\/src\/(airports\/|scenarios\/(missions|scenario)\.ts|aircraft\/catalog\.ts)|short-final-content:(scenarios|airports|aircraft|shift\/)/.test(
        id,
      ),
    ),
    [],
  );
});
