import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { increment, scenarioDay } from './import-sfo-operations.mjs';

const scenarios = resolve(import.meta.dirname, '../src/airports/sfo/scenarios');
// Operations use ICAO callsigns. The gate feed uses IATA marketing identifiers.
const carrier = new Map(
  (
    'UAL:UA DAL:DL AAL:AA SWA:WN ASA:AS JBU:B6 FFT:F9 ACA:AC TAI:AV EVA:BR ' +
    'WJA:WS QXE:AS AMX:AM CPA:CX ANA:NH CMP:CM KAL:KE SIA:SQ JAL:JL BAW:BA ' +
    'DLH:LH CSN:CZ PAL:PR SJX:JX CAL:CI JZA:AC AIC:AI MXY:MX SCX:SY CCA:CA ' +
    'POE:PD KLM:KL AFR:AF ITY:AZ ROU:AC SAS:SK CFG:DE APZ:YP UAE:EK EIN:EI ' +
    'TAP:TP TZP:ZG VIR:VS FLE:F8 THY:TK SWR:LX ANZ:NZ HVN:VN LOT:LO FBU:BF FJI:FJ AAR:OZ'
  )
    .split(' ')
    .map((pair) => pair.split(':')),
);
const skyWestPartners = ['UA', 'AS', 'DL', 'AA'];
const prefixes = [...new Set([...carrier.values(), ...skyWestPartners])].sort(
  (a, b) => b.length - a.length || a.localeCompare(b),
);
const parkingFields = [
  'spot_id',
  'spot_name',
  'type',
  'configuration',
  'category',
  'status',
  'start_date',
  'end_date',
];

function dateOffset(days) {
  const date = new Date(`${scenarioDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function source(dataset, params) {
  return `https://data.sf.gov/resource/${dataset}.json?${new URLSearchParams(params)}`;
}

const gateLimit = 10_000;
const parkingLimit = 20_000;
const gateQuery = source('chfu-j7tc', {
  $where: `time >= '${dateOffset(-1)}T00:00:00' AND time < '${dateOffset(2)}T00:00:00'`,
  $limit: gateLimit,
  $order: 'time',
});
const parkingQuery = source('2ymc-znns', { $limit: parkingLimit });

async function snapshot(path, url, limit) {
  let raw;
  if (path) raw = await readFile(path);
  else {
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!response.ok)
      throw new Error(`DataSF returned HTTP ${response.status} for ${url}`);
    raw = Buffer.from(await response.arrayBuffer());
  }
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length >= limit) {
    throw new Error(`Missing or possibly truncated DataSF snapshot: ${url}`);
  }
  return { rows, sha256: createHash('sha256').update(raw).digest('hex') };
}

function seconds(value) {
  // Compare floating local times as clock values. UTC arithmetic avoids
  // depending on the machine timezone and also handles neighboring dates.
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:[.,](\d+))?$/.exec(value);
  if (!match) throw new Error(`Expected a local gate timestamp: ${value}`);
  const [, date, clock, fraction] = match;
  return (
    (Date.parse(`${date}T${clock}Z`) - Date.parse(`${scenarioDay}T00:00:00Z`)) /
      1000 +
    Number('0.' + (fraction ?? '0').slice(0, 6))
  );
}

function flightNumber(value) {
  return value.replace(/^0+/, '') || '0';
}

function gateFlight(input) {
  const label = input.trim().toUpperCase();
  for (const prefix of prefixes) {
    const suffix = label.slice(prefix.length);
    if (label.startsWith(prefix) && /^\d+[A-Z]*$/.test(suffix)) {
      return { marketingCarrier: prefix, number: flightNumber(suffix) };
    }
  }
  return null;
}

function spotName(value) {
  const match = /^([A-Z]+)-?0*(\d+)([A-Z]*)$/.exec(value.trim().toUpperCase());
  return match ? match[1] + flightNumber(match[2]) + match[3] : value;
}

function uniqueMatches(candidates) {
  const reverse = new Map();
  for (const matches of candidates.values()) {
    for (const gate of matches) increment(reverse, gate);
  }
  return new Map(
    [...candidates].flatMap(([operation, matches]) =>
      matches.length === 1 && reverse.get(matches[0]) === 1
        ? [[operation, matches[0]]]
        : [],
    ),
  );
}

function join(operations, gateRows, parkingRows, arrivals) {
  const observations = new Map();
  for (const row of gateRows) {
    const eligible = arrivals
      ? row.transaction === 'ARR' &&
        (row.remark === 'Arrived' || row.remark === 'Landed')
      : row.transaction === 'DEP' && row.remark === 'Departed';
    if (!eligible || !/^[A-G]\d+[A-Z]*$/.test(row.gate ?? '')) continue;
    // Collapse identical assignment observations before requiring uniqueness.
    const key = JSON.stringify([
      row.time,
      row.airline,
      row.flight_number,
      row.terminal,
      row.gate,
    ]);
    observations.set(key, row);
  }
  const gates = [...observations.values()].flatMap((row) => {
    const flight = gateFlight(row.flight_number);
    return flight ? [{ ...flight, row, second: seconds(row.time) }] : [];
  });
  const movements = operations.filter((row) => row.arrival === arrivals);
  function candidates(operation, predicate) {
    const allowed =
      operation.carrier === 'SKW'
        ? skyWestPartners
        : [carrier.get(operation.carrier)];
    return gates.filter(
      (gate) =>
        allowed.includes(gate.marketingCarrier) &&
        predicate(gate, gate.second - operation.second),
    );
  }
  // Same-number arrivals usually appear up to five minutes earlier in the gate feed.
  const arrivalTimeMatches = (delta) => delta >= -300 && delta <= 0;
  const exactCandidates = new Map(
    movements.map((op) => [
      op.operation,
      candidates(
        op,
        (gate, delta) =>
          gate.number === flightNumber(op.flight.slice(3)) &&
          (arrivals ? arrivalTimeMatches(delta) : Math.abs(delta) <= 120),
      ),
    ]),
  );
  const exact = uniqueMatches(exactCandidates);
  const used = new Set(exact.values());
  // Infer only for operations with no flight-number candidate at all.
  const unresolved = movements.filter(
    (op) => !exactCandidates.get(op.operation).length,
  );
  const inferred = uniqueMatches(
    new Map(
      unresolved.map((op) => [
        op.operation,
        candidates(
          op,
          (gate, delta) =>
            !used.has(gate) &&
            (arrivals ? arrivalTimeMatches(delta) : Math.abs(delta) <= 60),
        ),
      ]),
    ),
  );

  const parking = new Map();
  for (const row of parkingRows) {
    if (
      row.start_date.slice(0, 10) > scenarioDay ||
      (row.end_date ?? '9999').slice(0, 10) < scenarioDay
    )
      continue;
    const spot = spotName(row.spot_name);
    const rows = parking.get(spot) ?? [];
    rows.push(row);
    parking.set(spot, rows);
  }

  return movements.map(({ operation, second }) => {
    const gate = exact.get(operation) ?? inferred.get(operation);
    if (!gate) return { operation, match: 'unmatched' };
    const row = {
      operation,
      match: exact.has(operation) ? 'flight-number' : 'carrier-time-inferred',
      gate: gate.row.gate,
      terminal: gate.row.terminal,
      flightNumber: gate.row.flight_number,
      airline: gate.row.airline,
      time: gate.row.time,
      delta: Math.trunc(gate.second - second) || 0,
    };
    const spots = parking.get(spotName(row.gate));
    if (spots?.length === 1) {
      row.parking = Object.fromEntries(
        parkingFields
          .filter((field) => Object.hasOwn(spots[0], field))
          .map((field) => [field, spots[0][field]]),
      );
    }
    return row;
  });
}

const { values } = parseArgs({
  options: {
    day: { type: 'string', default: resolve(scenarios, 'sfo-day.json') },
    arrivals: { type: 'boolean' },
    'gate-input': { type: 'string' },
    'parking-input': { type: 'string' },
    output: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log(
    'Usage: node scripts/export-sfo-gates.mjs [--arrivals] [--day <manifest>] [--gate-input <snapshot>] [--parking-input <snapshot>] [--output <path>]',
  );
} else {
  const day = JSON.parse(await readFile(values.day, 'utf8'));
  if (day.date !== scenarioDay)
    throw new Error(
      'Gate export must correspond to the frozen SFO Full Day date',
    );
  const [gates, parking] = await Promise.all([
    snapshot(values['gate-input'], gateQuery, gateLimit),
    values.arrivals
      ? undefined
      : snapshot(values['parking-input'], parkingQuery, parkingLimit),
  ]);
  const direction = values.arrivals ? 'arrivals' : 'departures';
  const rows = join(
    day.operations,
    gates.rows,
    parking?.rows ?? [],
    Boolean(values.arrivals),
  );
  const counts = new Map();
  for (const row of rows) increment(counts, row.match);
  const header = {
    date: scenarioDay,
    timezone: day.timezone,
    operationsSha256: day.rawSha256,
    gateQuery,
    gateSha256: gates.sha256,
    ...(parking ? { parkingQuery, parkingSha256: parking.sha256 } : {}),
    counts: Object.fromEntries(counts),
    ...(parking
      ? { parkingMatched: rows.filter((row) => row.parking).length }
      : {}),
  };
  const records = rows.map((row) => '    ' + JSON.stringify(row)).join(',\n');
  await writeFile(
    values.output ??
      resolve(
        scenarios,
        values.arrivals ? 'sfo-arrival-gates.json' : 'sfo-departure-gates.json',
      ),
    JSON.stringify(header, null, 2).slice(0, -2) +
      ',\n  "' +
      direction +
      '": [\n' +
      records +
      '\n  ]\n}\n',
  );
}
