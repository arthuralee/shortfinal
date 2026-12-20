import {
  exportOperations,
  increment,
  scenarioDay,
} from './import-sfo-operations.mjs';

const START = 17 * 3600;
const END = START + 3600;
const RUNWAYS = ['28L', '28R', '01L', '01R'];
const isJetOrRegional = (category) => category === 'J' || category === 'R';

await exportOperations({
  date: scenarioDay,
  filename: 'sfo-busy-hour.json',
  usage: 'export-sfo-busy-hour.mjs',
  select(day, raw) {
    const observed = JSON.parse(raw).filter(
      (row) => row.flight_date_time.slice(11, 13) === '17',
    );
    const excluded = new Map();
    const actualIds = new Set();
    for (const row of observed) {
      if (isJetOrRegional(row.aircraft_category))
        actualIds.add(Number(row.operation_no));
      else increment(excluded, row.aircraft_category ?? '(missing)');
    }
    const operations = day.operations.filter(
      (row) =>
        row.second >= START &&
        row.second < END &&
        isJetOrRegional(row.category),
    );
    if (
      !operations.length ||
      actualIds.size !== operations.length ||
      operations.some((row) => !actualIds.has(row.operation))
    ) {
      throw new Error(
        'At least one recorded jet/regional operation could not normalize',
      );
    }
    if (
      new Set(operations.map((row) => row.flight)).size !== operations.length
    ) {
      throw new Error('Duplicate callsigns require operational identity work');
    }

    const runways = Object.fromEntries(
      RUNWAYS.map((name) => [name, { arrivals: 0, departures: 0 }]),
    );
    const pairCounts = new Map();
    for (const row of operations) {
      if (!RUNWAYS.includes(row.runway))
        throw new Error('Selected West Plan hour used an unexpected runway');
      if (!row.remote)
        throw new Error('An operation is missing its origin or destination');
      runways[row.runway][row.arrival ? 'arrivals' : 'departures']++;
      increment(pairCounts, `${row.carrier}/${row.type}`);
    }
    const pairs = [...pairCounts]
      .sort(([a, aCount], [b, bCount]) => bCount - aCount || (a < b ? -1 : 1))
      .map(([key, count]) => {
        const [carrier, type] = key.split('/');
        return { carrier, type, operations: count };
      });

    const { date, source, license, timezone, query, rawSha256 } = day;
    return {
      date,
      source,
      license,
      timezone,
      query,
      rawSha256,
      start: START,
      end: END,
      sourceCount: new Set(observed.map((row) => Number(row.operation_no)))
        .size,
      excludedCategories: Object.fromEntries(excluded),
      scope:
        'Recorded jet and regional movements; no business/helicopter traffic',
      runways,
      pairs,
      operations,
    };
  },
});
