import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const SOURCE = '43zc-xw3x';
const ENDPOINT = `https://data.sf.gov/resource/${SOURCE}.json`;
const FIELDS = [
  'operation_no',
  'flight_date_time',
  'operation_type',
  'runway_name',
  'aircraft_type',
  'aircraft_category',
  'airline',
  'other_port',
  'flight_no',
];
const LIMIT = 5000;
const scenarioDirectory = resolve(
  import.meta.dirname,
  '../src/airports/sfo/scenarios',
);
export const scenarioDay = '2026-09-30';

function localDate(day) {
  const date = new Date(`${day}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== day ||
    day.startsWith('0000-')
  ) {
    throw new Error('Expected an SFO local date (YYYY-MM-DD)');
  }
  return date;
}

function sourceUrl(day) {
  const next = localDate(day);
  next.setUTCDate(next.getUTCDate() + 1);
  const where =
    `flight_date_time >= '${day}T00:00:00' and ` +
    `flight_date_time < '${next.toISOString().split('T')[0]}T00:00:00' and ` +
    "airport_code='SFO' and operation_type in ('A','D')";
  const query = new URLSearchParams({
    $select: 'distinct ' + FIELDS.join(','),
    $where: where,
    $order: 'flight_date_time,operation_no',
    $limit: LIMIT,
  });
  return `${ENDPOINT}?${query}`;
}

async function readOperations(day, input) {
  if (input) return readFile(input);
  const response = await fetch(sourceUrl(day), {
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw new Error(`DataSF returned HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export function increment(counts, key) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function normalizeDay(raw, day) {
  const query = sourceUrl(day);
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.length || rows.length >= LIMIT) {
    throw new Error('Missing data or possibly truncated day export');
  }

  const byOperation = new Map();
  for (const row of rows) {
    // DataSF supplies floating local times. Reading clock fields directly also
    // preserves every recorded second on daylight saving transition days.
    const timestamp =
      /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:[.,]\d+)?$/.exec(
        row.flight_date_time,
      );
    if (!timestamp || timestamp[1] !== day) {
      throw new Error(
        'Source results unexpectedly outside requested floating local day',
      );
    }
    const [, , hour, minute, second] = timestamp;
    const id = String(row.operation_no).trim();
    const operation = /^\+?\d+$/.test(id) ? Number(id) : NaN;
    const role = row.operation_type;
    if (
      !Number.isSafeInteger(operation) ||
      operation < 1 ||
      !['A', 'D'].includes(role)
    ) {
      throw new Error(`Unexpected record ${operation} ${role}`);
    }

    const text = (key) => (row[key] ?? '').trim().toUpperCase();
    const normalized = {
      operation,
      second: hour * 3600 + minute * 60 + Number(second),
      arrival: role === 'A',
      runway: text('runway_name'),
      carrier: text('airline'),
      type: text('aircraft_type'),
      flight: text('flight_no'),
      remote: text('other_port'),
      category: text('aircraft_category'),
    };
    if (
      byOperation.has(operation) &&
      JSON.stringify(byOperation.get(operation)) !== JSON.stringify(normalized)
    ) {
      throw new Error(`Conflicting payload for operation ${operation}`);
    }
    byOperation.set(operation, normalized);
  }

  const excluded = new Map();
  const operations = [];
  for (const op of [...byOperation.values()].sort(
    (a, b) => a.second - b.second || a.operation - b.operation,
  )) {
    if (!/^[A-Z]{3}$/.test(op.carrier))
      increment(excluded, 'unknownOperatingCarrier');
    else if (!/^[A-Z0-9]{2,4}$/.test(op.type))
      increment(excluded, 'unknownAircraftType');
    else if (
      !op.flight.startsWith(op.carrier) ||
      !/^[A-Z0-9]{4,11}$/.test(op.flight)
    ) {
      increment(excluded, 'unknownOrMismatchingFlightId');
    } else operations.push(op);
  }

  return {
    date: day,
    source: SOURCE,
    license: 'ODC-PDDL-1.0',
    timezone: 'America/Los_Angeles',
    query,
    rawSha256: createHash('sha256').update(raw).digest('hex'),
    sourceCount: byOperation.size,
    excluded: Object.fromEntries(excluded),
    operations,
  };
}

export async function exportOperations({ date, filename, usage, select }) {
  const { values, positionals } = parseArgs({
    allowPositionals: !date,
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      `Usage: node scripts/${usage} [--input <saved DataSF response>] [--output <path>]`,
    );
    return;
  }
  if (!date && positionals.length !== 1)
    throw new Error('Expected an SFO local date (YYYY-MM-DD)');
  const day = date ?? positionals[0];
  localDate(day);
  const raw = await readOperations(day, values.input);
  const { operations, ...header } = select(normalizeDay(raw, day), raw);
  const rows = operations.map((op) => '    ' + JSON.stringify(op)).join(',\n');
  await writeFile(
    values.output ?? resolve(scenarioDirectory, filename),
    JSON.stringify(header, null, 2).slice(0, -2) +
      ',\n  "operations": [\n' +
      rows +
      '\n  ]\n}\n',
  );
}

if (import.meta.main) {
  await exportOperations({
    filename: 'sfo-historical-operations.json',
    usage: 'import-sfo-operations.mjs <YYYY-MM-DD>',
    select(day) {
      const { operations } = day;
      const carriers = new Set(operations.map((op) => op.carrier)).size;
      const types = new Set(operations.map((op) => op.type)).size;
      const pairs = new Set(operations.map((op) => `${op.carrier}/${op.type}`))
        .size;
      console.log(
        `${operations.length}/${day.sourceCount} operations; ${carriers} carriers, ${types} types, ${pairs} carrier/type pairs`,
      );
      return day;
    },
  });
}
