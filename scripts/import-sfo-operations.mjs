import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const source = '43zc-xw3x';
const fields = [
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
const limit = 5000;
const defaultOutput = new URL(
  '../src/game/data/sfo-historical-operations.json',
  import.meta.url,
);

function sourceUrl(day) {
  const date = new Date(day + 'T00:00:00Z');
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== day
  ) {
    throw new Error('Expected a valid SFO local date (YYYY-MM-DD)');
  }
  date.setUTCDate(date.getUTCDate() + 1);
  const nextDay = date.toISOString().split('T')[0];
  const where =
    `flight_date_time >= '${day}T00:00:00' and ` +
    `flight_date_time < '${nextDay}T00:00:00' and ` +
    "airport_code='SFO' and operation_type in ('A','D')";
  const params = new URLSearchParams({
    $select: 'distinct ' + fields.join(','),
    $where: where,
    $order: 'flight_date_time,operation_no',
    $limit: limit,
  });
  return `https://data.sf.gov/resource/${source}.json?${params}`;
}

export async function readOperations(day, input) {
  const query = sourceUrl(day);
  let raw;
  if (input !== undefined) {
    raw = await readFile(input);
  } else {
    const response = await fetch(query, {
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok)
      throw new Error(`DataSF returned HTTP ${response.status}`);
    raw = Buffer.from(await response.arrayBuffer());
  }
  const rows = JSON.parse(raw.toString('utf8'));
  if (!Array.isArray(rows) || rows.length === 0 || rows.length >= limit) {
    throw new Error('Missing data or possibly truncated day export');
  }

  const metadata = {
    date: day,
    source,
    license: 'ODC-PDDL-1.0',
    timezone: 'America/Los_Angeles',
    query,
    rawSha256: createHash('sha256').update(raw).digest('hex'),
  };
  return { rows, metadata };
}

export function normalizeOperations(rows, day) {
  const byOperation = new Map();
  const clean = (value = '') => value.trim().toUpperCase();
  for (const row of rows) {
    // DataSF timestamps are local wall time, including on daylight-saving dates.
    const time =
      /^\d{4}-\d{2}-\d{2}[T ]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(
        row.flight_date_time,
      );
    if (!time || row.flight_date_time.slice(0, 10) !== day) {
      throw new Error(
        'Source results unexpectedly outside requested floating local day',
      );
    }
    const id = row.operation_no;
    const operation = Number(id);
    const role = row.operation_type;
    if (
      !/^\+?\d+$/.test(String(id).trim()) ||
      !Number.isSafeInteger(operation) ||
      operation < 1 ||
      (role !== 'A' && role !== 'D')
    ) {
      throw new Error(`Unexpected record ${id} ${role}`);
    }

    const normalized = {
      operation,
      second: Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]),
      arrival: role === 'A',
      runway: clean(row.runway_name),
      carrier: clean(row.airline),
      type: clean(row.aircraft_type),
      flight: clean(row.flight_no),
      remote: clean(row.other_port),
      category: clean(row.aircraft_category),
    };
    const previous = byOperation.get(operation);
    if (previous && !isDeepStrictEqual(previous, normalized)) {
      throw new Error(`Conflicting payload for operation ${operation}`);
    }
    byOperation.set(operation, normalized);
  }

  const excluded = {};
  const operations = [];
  const ordered = [...byOperation.values()].sort(
    (a, b) => a.second - b.second || a.operation - b.operation,
  );
  for (const op of ordered) {
    let reason;
    if (!/^[A-Z]{3}$/.test(op.carrier)) {
      reason = 'unknownOperatingCarrier';
    } else if (!/^[A-Z0-9]{2,4}$/.test(op.type)) {
      reason = 'unknownAircraftType';
    } else if (
      !op.flight.startsWith(op.carrier) ||
      !/^[A-Z0-9]{4,11}$/.test(op.flight)
    ) {
      reason = 'unknownOrMismatchingFlightId';
    }
    if (reason) {
      excluded[reason] = (excluded[reason] ?? 0) + 1;
    } else {
      operations.push(op);
    }
  }
  return { sourceCount: byOperation.size, excluded, operations };
}

export function writeOperations(output, { operations, ...header }) {
  const prefix = JSON.stringify(header, null, 2).slice(0, -2);
  const lines = operations.map((op) => '    ' + JSON.stringify(op)).join(',\n');
  return writeFile(
    output,
    prefix + ',\n  "operations": [\n' + lines + '\n  ]\n}\n',
  );
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });
  if (values.help || positionals.length !== 1) {
    console.log(
      'Usage: node scripts/import-sfo-operations.mjs YYYY-MM-DD [--input FILE] [--output FILE]',
    );
    process.exitCode = values.help ? 0 : 1;
  } else {
    const [day] = positionals;
    const { rows, metadata } = await readOperations(day, values.input);
    const { sourceCount, excluded, operations } = normalizeOperations(
      rows,
      day,
    );
    await writeOperations(values.output ?? defaultOutput, {
      ...metadata,
      sourceCount,
      excluded,
      operations,
    });
    const carriers = new Set(operations.map(({ carrier }) => carrier)).size;
    const types = new Set(operations.map(({ type }) => type)).size;
    const pairs = new Set(
      operations.map(({ carrier, type }) => `${carrier} ${type}`),
    ).size;
    console.log(
      `${operations.length}/${sourceCount} operations; ${carriers} carriers, ${types} types, ${pairs} carrier/type pairs`,
    );
  }
}
