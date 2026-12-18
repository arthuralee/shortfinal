import { isDeepStrictEqual, parseArgs } from 'node:util';
import {
  normalizeOperations,
  readOperations,
  writeOperations,
} from './import-sfo-operations.mjs';

const day = '2026-09-30';
const hour = 17;
const start = hour * 3600;
const end = start + 3600;
const defaultOutput = new URL(
  '../src/game/data/sfo-busy-hour.json',
  import.meta.url,
);
const airlineCategories = new Set(['J', 'R']);

const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    output: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log(
    'Usage: node scripts/export-sfo-busy-hour.mjs [--input FILE] [--output FILE]',
  );
} else {
  const { rows, metadata } = await readOperations(day, values.input);
  const { operations: normalized } = normalizeOperations(rows, day);
  const operations = normalized.filter(
    ({ second, category }) =>
      start <= second && second < end && airlineCategories.has(category),
  );
  const observed = rows.filter(
    (row) => row.flight_date_time.slice(11, 13) === String(hour),
  );
  const observedIds = new Set(observed.map((row) => Number(row.operation_no)));
  const airlineIds = new Set();
  const excludedCategories = new Map();
  for (const row of observed) {
    const category = row.aircraft_category ?? '(missing)';
    if (airlineCategories.has(category)) {
      airlineIds.add(Number(row.operation_no));
    } else {
      excludedCategories.set(
        category,
        (excludedCategories.get(category) ?? 0) + 1,
      );
    }
  }

  if (
    !operations.length ||
    !isDeepStrictEqual(
      airlineIds,
      new Set(operations.map((op) => op.operation)),
    )
  ) {
    throw new Error(
      'At least one recorded jet/regional operation could not normalize',
    );
  }
  if (operations.length !== new Set(operations.map((op) => op.flight)).size) {
    throw new Error('Duplicate callsigns require operational identity work');
  }

  const runways = {
    '28L': { arrivals: 0, departures: 0 },
    '28R': { arrivals: 0, departures: 0 },
    '01L': { arrivals: 0, departures: 0 },
    '01R': { arrivals: 0, departures: 0 },
  };
  const pairCounts = new Map();
  for (const op of operations) {
    if (!Object.hasOwn(runways, op.runway)) {
      throw new Error('Selected West Plan hour used an unexpected runway');
    }
    if (!op.remote) {
      throw new Error('An operation is missing its origin or destination');
    }
    runways[op.runway][op.arrival ? 'arrivals' : 'departures']++;
    const key = `${op.carrier} ${op.type}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const pairs = [...pairCounts.keys()]
    .sort()
    .sort((a, b) => pairCounts.get(b) - pairCounts.get(a))
    .map((key) => {
      const [carrier, type] = key.split(' ');
      return { carrier, type, operations: pairCounts.get(key) };
    });

  await writeOperations(values.output ?? defaultOutput, {
    ...metadata,
    start,
    end,
    sourceCount: observedIds.size,
    excludedCategories: Object.fromEntries(excludedCategories),
    scope:
      'Recorded jet and regional movements; no business/helicopter traffic',
    runways,
    pairs,
    operations,
  });
}
