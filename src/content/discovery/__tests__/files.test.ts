import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'vite';
import { discoverContent } from '../../../../vite.content.ts';

test('new content files are bundled without registry entries', async () => {
  const root = await mkdtemp(
    join(import.meta.dirname, '../../../../node_modules/.content-test-'),
  );
  try {
    for (const directory of [
      'src/airports/lake/scenarios',
      'src/airports/lake/scenery',
      'src/aircraft',
    ])
      await mkdir(join(root, directory), { recursive: true });
    await Promise.all([
      writeFile(
        join(root, 'src/airports/lake/airport.ts'),
        'export default "lake"',
      ),
      writeFile(
        join(root, 'src/airports/lake/scenarios/night.scenario.ts'),
        'export default "night"',
      ),
      writeFile(
        join(root, 'src/airports/lake/scenarios/helper.ts'),
        'throw new Error("Scenario helper was auto-loaded")',
      ),
      writeFile(
        join(root, 'src/airports/lake/scenery/index.ts'),
        'export default "tower"',
      ),
      writeFile(
        join(root, 'src/airports/lake/scenery/plan.ts'),
        'export default "plan"',
      ),
      writeFile(join(root, 'src/aircraft/test.json'), '{"type":"TEST"}'),
      writeFile(
        join(root, 'entry.ts'),
        [
          'export { default as airports } from "#content/airports"',
          'export { default as scenarios } from "#content/scenarios"',
          'export { default as scenery } from "#content/scenery"',
          'export { default as plans } from "#content/plans"',
          'export { default as aircraft } from "#content/aircraft"',
        ].join('\n'),
      ),
    ]);
    const result = await build({
      root,
      configFile: false,
      publicDir: false,
      logLevel: 'silent',
      plugins: [discoverContent(root)],
      build: {
        write: false,
        lib: { entry: join(root, 'entry.ts'), formats: ['es'] },
      },
    });
    const code = result[0].output[0].code;
    const { airports, scenarios, scenery, plans, aircraft } = await import(
      'data:text/javascript,' + encodeURIComponent(code)
    );
    assert.deepEqual(airports, ['lake']);
    assert.deepEqual(scenarios, ['night']);
    assert.deepEqual(scenery, ['tower']);
    assert.deepEqual(plans, ['plan']);
    assert.deepEqual(aircraft, [{ type: 'TEST' }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
