import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const defaultBaseline = new URL('./benchmark-baseline.json', import.meta.url);

export function compareMetrics(measured, baseline, tolerancePercent) {
  const warnings = [];
  for (const [metric, actual] of Object.entries(measured)) {
    const reference = baseline[metric];
    if (reference === undefined) {
      warnings.push({ metric, actual, reason: 'missing baseline' });
      continue;
    }
    if (!Number.isFinite(reference) || reference < 0)
      throw new Error('Invalid benchmark baseline for ' + metric);

    const timing = metric.endsWith('Ms');
    const isCount = /(?:requests|meshes|liveries|paidRadio\.[a-z]+)/.test(
      metric,
    );
    const percent = tolerancePercent ?? (timing ? 40 : isCount ? 10 : 15);
    const noiseFloor = timing ? (metric.startsWith('browser.') ? 5 : 0.1) : 0;
    const limit = reference + Math.max(noiseFloor, (reference * percent) / 100);
    if (actual > limit) warnings.push({ metric, actual, reference, limit });
  }
  return warnings;
}

function collectMetrics(simulation, browser) {
  const metrics = {};
  for (const [aircraft, result] of Object.entries(simulation.ticks))
    metrics['simulation.tick' + aircraft + '.p95CpuMs'] = result.p95CpuMs;
  metrics['simulation.parse.p95CpuMs'] = simulation.radio.parse.p95CpuMs;
  metrics['simulation.preview.p95CpuMs'] = simulation.radio.preview.p95CpuMs;
  metrics['simulation.day.endHeapBytes'] =
    simulation.day.samples.at(-1).heapUsedBytes;
  if (browser) {
    for (const [phase, assets] of Object.entries(browser.assets))
      for (const [name, value] of Object.entries(assets))
        metrics['browser.' + phase + '.' + name] = value;
    metrics['browser.frames.p95Ms'] = browser.frames.p95Ms;
    for (const [operation, count] of Object.entries(browser.paidRadio))
      metrics['paidRadio.' + operation] = count;
  }
  return Object.fromEntries(
    Object.entries(metrics).map(([name, value]) => [
      name,
      name.endsWith('Ms') ? Number(value.toFixed(3)) : value,
    ]),
  );
}

async function run(args) {
  const { values } = parseArgs({
    args,
    options: {
      baseline: { type: 'string' },
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      'node-only': { type: 'boolean' },
      tolerance: { type: 'string' },
      'write-baseline': { type: 'string' },
    },
  });
  if (values.help) {
    console.log(
      'node scripts/benchmark.mjs [--node-only] [--json] [--baseline PATH] [--tolerance PERCENT] [--write-baseline PATH]',
    );
    return;
  }
  const tolerance =
    values.tolerance === undefined ? undefined : Number(values.tolerance);
  if (
    tolerance !== undefined &&
    (!values.tolerance.trim() || !Number.isFinite(tolerance) || tolerance < 0)
  )
    throw new Error('--tolerance expects a nonnegative percentage');

  if (!globalThis.gc) {
    const result = spawnSync(
      process.execPath,
      ['--expose-gc', process.argv[1], ...args],
      { stdio: 'inherit' },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
    return;
  }

  const { benchmarkSimulation } = await import('./benchmark-simulation.mjs');
  const simulation = benchmarkSimulation();
  const browser = values['node-only']
    ? undefined
    : await (await import('./benchmark-browser.mjs')).benchmarkBrowser();
  const environment = {
    node: process.versions.node,
    platform: process.platform + '-' + process.arch,
  };
  if (browser) environment.chromium = browser.chromium;
  const metrics = collectMetrics(simulation, browser);
  let warnings = [];
  if (values['write-baseline']) {
    await writeFile(
      values['write-baseline'],
      JSON.stringify({ environment, metrics }, null, 2) + '\n',
    );
  } else {
    const baseline = JSON.parse(
      await readFile(values.baseline ?? defaultBaseline, 'utf8'),
    );
    warnings = compareMetrics(metrics, baseline.metrics, tolerance);
  }

  if (values.json) {
    console.log(
      JSON.stringify(
        { environment, simulation, browser, metrics, warnings },
        null,
        2,
      ),
    );
    return;
  }
  console.log('Short Final benchmark', JSON.stringify(environment));
  for (const [metric, actual] of Object.entries(metrics))
    console.log(metric, actual);
  console.log(
    'Full-day memory checkpoints',
    JSON.stringify(simulation.day.samples),
  );
  if (browser)
    console.log(
      'Mocked provider operations',
      JSON.stringify(browser.paidRadio),
    );
  for (const warning of warnings) {
    const detail =
      warning.reason ??
      warning.actual +
        ' exceeds ' +
        Number(warning.limit.toFixed(3)) +
        ' (baseline ' +
        warning.reference +
        ')';
    console.warn('Advisory benchmark warning', warning.metric, detail);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await run(process.argv.slice(2));
