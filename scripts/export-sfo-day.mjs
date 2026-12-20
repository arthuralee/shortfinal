import {
  exportOperations,
  increment,
  scenarioDay,
} from './import-sfo-operations.mjs';

const RUNWAYS = new Set(['01L', '01R', '28L', '28R']);

await exportOperations({
  date: scenarioDay,
  filename: 'sfo-day.json',
  usage: 'export-sfo-day.mjs',
  select({ operations: normalized, excluded: initialExclusions, ...header }) {
    const operations = [];
    const seen = new Set();
    const excluded = new Map(Object.entries(initialExclusions));
    for (const row of normalized) {
      if (!['J', 'R'].includes(row.category)) {
        increment(excluded, 'outsideJetRegionalScope');
        continue;
      }
      if (
        !RUNWAYS.has(row.runway) ||
        (row.arrival && row.runway.startsWith('01'))
      ) {
        throw new Error(`Unmodeled runway use in operation ${row.operation}`);
      }
      if (!row.remote || !/^[A-Z]{3}[0-9]+[A-Z]*$/.test(row.flight)) {
        throw new Error(
          `Incomplete or unrecognized operation ${row.operation}`,
        );
      }
      const { operation, ...movement } = row;
      const signature = JSON.stringify(movement);
      if (seen.has(signature)) increment(excluded, 'identicalMovement');
      else {
        seen.add(signature);
        operations.push(row);
      }
    }
    const excludedCount = [...excluded.values()].reduce(
      (sum, count) => sum + count,
      0,
    );
    if (
      !operations.length ||
      operations.length + excludedCount !== header.sourceCount
    ) {
      throw new Error('Day totals do not reconcile');
    }
    return { ...header, excluded: Object.fromEntries(excluded), operations };
  },
});
