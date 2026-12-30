import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkArchitecture } from '../check-architecture.mjs';

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'short-final-architecture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries({
    'package.json': JSON.stringify({
      name: 'short-final-fixture',
      type: 'module',
      imports: {
        '#terminal': './src/airports/harbor/airport.ts',
      },
    }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ES2023',
        lib: ['ES2023'],
        module: 'ESNext',
        moduleResolution: 'Bundler',
        allowImportingTsExtensions: true,
        verbatimModuleSyntax: true,
        noEmit: true,
        paths: { '@/*': ['./src/*'] },
        types: [],
      },
      include: ['src/**/*.ts'],
      exclude: ['**/__tests__/**'],
    }),
    'src/platform.d.ts':
      'declare function fetch(input: string): Promise<unknown>;',
    'src/airports/harbor/airport.ts': `export const airport = { code: 'HBR', name: 'Harbor', city: 'Harbor City' };`,
    ...files,
  })) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

const summarize = (messages) =>
  messages.map(({ file, rule }) => `${rule} ${file}`);

test('resolves aliases, re-exports, static dynamic imports, and inline type dependencies', (t) => {
  const root = fixture(t, {
    'src/simulation/tower.ts': `
      import { fromBarrel } from '../scenarios/barrel.ts';
      const airportImport = '#terminal';
      export const load = () => import(airportImport);
      export const unknown = (name: string) => import(name);
      export { fromBarrel };
      import { type Fake } from '@/render/view';
      export type FromUI = typeof import('@/ui/panel').panel;
    `,
    'src/scenarios/barrel.ts': `export { default as fromBarrel } from '@/scenarios/missions';`,
    'src/scenarios/missions.ts': `export default new Map();`,
    'src/simulation/movement/dynamics.ts': `export { performance } from '@/aircraft/catalog';`,
    'src/aircraft/catalog.ts': `export const performance = 123;`,
    'src/ui/panel.ts': `
      export const panel = {};
      export { training } from '@/certification/fixtures/training';
      export type { Legacy } from '@/legacy/demo';
      export { legacyRuntime } from '../../support.mjs';
    `,
    'src/certification/fixtures/training.ts': `export const training = {};`,
    'src/render/view.ts': `export type Fake = string;`,
    'src/legacy/demo.ts': `export type Legacy = string; export const legacyRuntime = true;`,
    'support.mjs': `export { legacyRuntime } from './src/legacy/demo.ts';`,
  });
  const { messages } = checkArchitecture(root, {});
  assert.deepEqual(summarize(messages), [
    'retired-code src/legacy/demo.ts',
    'simulation-dependency src/scenarios/barrel.ts',
    'aircraft-physics src/simulation/movement/dynamics.ts',
    'simulation-dependency src/simulation/tower.ts',
    'module-resolution src/simulation/tower.ts',
    'simulation-dependency src/simulation/tower.ts',
    'simulation-dependency src/simulation/tower.ts',
    'production-dependency src/ui/panel.ts',
    'production-dependency src/ui/panel.ts',
    'production-dependency support.mjs',
  ]);
  assert.match(
    messages[1].detail,
    /tower\.ts -> .*barrel\.ts -> .*missions\.ts/,
  );
  assert.match(messages[3].detail, /harbor\/airport\.ts/);
});

test('finds ambient effects, paid network bypasses, and direct writes outside the shift host', (t) => {
  const root = fixture(t, {
    'src/simulation/types.ts': `
      export interface Aircraft { phase: string }
      export interface Shift { events: string[]; t: number; planes: Record<string, Aircraft> }
    `,
    'src/simulation/tower.ts': `
      import type { Shift } from './types.ts';
      export function execute(state: Shift) { state.t++; }
      export { clock } from './clock.ts';
    `,
    'src/simulation/clock.ts': `
      const { random: randomNumber } = Math;
      export const clock = () => globalThis['Date'].now() + randomNumber() + new Date().getTime();
      export const net = () => fetch('/status');
    `,
    'src/radio/realtime.ts': `
      import { execute as bypass } from '@/simulation/tower';
      import type { Shift } from '@/simulation/types';
      export function handle(state: Shift) {
        const { events } = state;
        events.push('applied');
        state.t++;
        Object.assign(state, { t: 4 });
        bypass(state);
      }
    `,
    'src/session/shift-host.ts': `
      import type { Aircraft, Shift } from '@/simulation/types';
      export type View = Readonly<Omit<Shift, 'planes'>> & { readonly planes: Readonly<Record<string, Readonly<Aircraft>>> };
      export function createShiftHost(state: Shift) { return { view: state as View }; }
    `,
    'src/ui/state.ts': `
      import { createShiftHost, type View } from '@/session/shift-host';
      import type { Shift } from '@/simulation/types';
      export function copyEvents(state: Shift) {
        const { events } = createShiftHost(state).view;
        events.push('applied');
      }
      export function clearEvents(view: View) { view.events.splice(0); }
    `,
    'src/ui/proxy.ts': `
      const origin = 'https://some-service.example';
      const request = globalThis.fetch;
      export const send = (path: string) => request(origin + path);
    `,
    'src/server/voice.ts': `
      const endpoint = 'https://api.openai.com/v1';
      export const send = () => fetch(endpoint + '/audio/transcriptions');
    `,
  });
  const { messages } = checkArchitecture(root, {});
  assert.equal(
    messages.filter(({ rule }) => rule === 'simulation-writes').length,
    6,
  );
  assert.equal(
    messages.filter(({ rule }) => rule === 'provider-network').length,
    3,
  );
  assert.equal(
    messages.filter(({ rule }) => rule === 'simulation-effects').length,
    4,
  );
  assert.ok(messages.every(({ severity }) => severity === 'error'));
});

test('permits explicit input, type contracts, trusted adapters, and test fixtures', (t) => {
  const root = fixture(t, {
    'src/simulation/dynamics.ts': `
      import type { Mission } from '@/scenarios/definition';
      export const step = (mission: Mission, timestamp: number) => mission.seconds + new Date(timestamp).getTime();
      export function sample(Math: { random(): number }) { return Math.random(); }
    `,
    'src/scenarios/definition.ts': `
      import { airport } from '#terminal';
      export interface Mission { seconds: number; airport: typeof airport }
    `,
    'src/ui/controls.ts': `
      import { createShiftHost } from '@/session/shift-host';
      createShiftHost().submit({ action: 'land' });
      export const localRequest = () => fetch('/api/radio/status');
    `,
    'src/session/shift-host.ts': `export const createShiftHost = () => ({ submit(_intent: { action: string }) {} });`,
    'src/server/providers/openai/request.ts': `export const send = () => fetch('https://api.openai.com/v1/models');`,
    'src/__fixtures__/clock.ts': `export const testClock = () => Date.now();`,
    'src/simulation/__tests__/demo.test.ts': `import '../../__fixtures__/clock.ts';`,
  });
  assert.deepEqual(checkArchitecture(root, {}).messages, []);
});

test('ratchets strict diagnostics by file and rejects airport literals and warns on complexity', (t) => {
  const branches = Array.from(
    { length: 21 },
    (_, n) => `if (arg === ${n}) return ${n};`,
  ).join('\n');
  const root = fixture(t, {
    'src/ui/airports.ts': `
      export const airport = 'HBR';
      export const chooseRunway = (rwy?: string) => rwy ?? '27';
      export function legacy(arg) { ${branches} return 0; }
    `,
    'src/ui/new.ts': `export const implicit = (arg) => arg;`,
    'src/ui/suppress.ts': `// @ts-ignore\nexport const suppressed = () => misspelled;`,
  });
  const { messages } = checkArchitecture(root, {
    strict: { 'src/ui/airports.ts': 1 },
  });
  assert.equal(
    messages.filter(
      (m) => m.rule === 'airport-literal' && m.severity === 'error',
    ).length,
    2,
  );
  assert.deepEqual(summarize(messages), [
    'airport-literal src/ui/airports.ts',
    'airport-literal src/ui/airports.ts',
    'complexity src/ui/airports.ts',
    'strict-types src/ui/new.ts',
    'strict-types src/ui/suppress.ts',
  ]);
});

test('a deleted or simplified module cannot leave slack in the baseline', (t) => {
  const root = fixture(t, { 'src/ui/demo.ts': 'export const current = true;' });
  const { messages } = checkArchitecture(root, {
    decisions: { 'src/ui/demo.ts': { old: 22 } },
    lines: { 'src/ui/gone.ts': 510 },
  });
  assert.equal(
    messages.filter(
      (m) => m.rule === 'stale-baseline' && m.severity === 'error',
    ).length,
    2,
  );
});
