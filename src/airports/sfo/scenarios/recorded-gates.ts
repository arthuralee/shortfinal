import type { GateAssignment as Gate } from '../../../simulation/types.ts';
import day from './sfo-day.json' with { type: 'json' };
import arrivalData from './sfo-arrival-gates.json' with { type: 'json' };
import departureData from './sfo-departure-gates.json' with { type: 'json' };

type GateRow = { operation: number; match: string; gate?: string };

function historicalGates(
  manifest: { date: string; operationsSha256: string },
  rows: GateRow[],
  arrival: boolean,
) {
  if (manifest.date !== day.date || manifest.operationsSha256 !== day.rawSha256)
    throw new Error('Gate assignments do not belong to the recorded SFO day');
  const assignments = new Map<number, Gate>();
  for (const { operation, match, gate } of rows) {
    if (
      assignments.has(operation) ||
      (match !== 'flight-number' &&
        match !== 'carrier-time-inferred' &&
        match !== 'unmatched') ||
      (match === 'unmatched'
        ? gate !== undefined
        : !/^[A-G]\d+[A-Z]*$/.test(gate ?? ''))
    )
      throw new Error('Invalid historical gate for SFO operation ' + operation);
    assignments.set(operation, { match, ...(gate ? { gate } : {}) });
  }
  const operations = day.operations.filter((op) => op.arrival === arrival);
  if (
    assignments.size !== operations.length ||
    operations.some((op) => !assignments.has(op.operation))
  )
    throw new Error(
      'Historical gate manifest does not cover each SFO operation',
    );
  return assignments;
}

export const historicalArrivals = historicalGates(
  arrivalData,
  arrivalData.arrivals,
  true,
);
export const historicalDepartures = historicalGates(
  departureData,
  departureData.departures,
  false,
);

export function concourseStand(gate: string) {
  const concourse = gate[0].toLowerCase();
  const number = Number.parseInt(gate.slice(1), 10);
  // B and F use two representative positions each to distribute the busy streams.
  if (concourse === 'b')
    return number <= 13 ? 'concourse-b-north' : 'concourse-b-south';
  if (concourse === 'f')
    return number <= 10 ? 'concourse-f-short' : 'concourse-f-long';
  return 'concourse-' + concourse;
}

const observations = day.operations.flatMap((op) => {
  const gate = (op.arrival ? historicalArrivals : historicalDepartures).get(
    op.operation,
  );
  return gate?.match === 'flight-number' && gate.gate
    ? [{ ...op, stand: concourseStand(gate.gate) }]
    : [];
});

export function arrivalStandFor(
  op: (typeof day.operations)[number],
  gate: string | undefined,
) {
  if (gate) return concourseStand(gate);
  const byCarrier = observations.filter((row) => row.carrier === op.carrier);
  const byRoute = byCarrier.filter((row) => row.remote === op.remote);
  const byType = byCarrier.filter((row) => row.type === op.type);
  const comparable = byRoute.length
    ? byRoute
    : byType.length
      ? byType
      : byCarrier;
  const counts = new Map<string, number>();
  for (const { stand } of comparable)
    counts.set(stand, (counts.get(stand) ?? 0) + 1);
  return (
    [...counts].sort(
      ([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b),
    )[0]?.[0] ?? 'concourse-a'
  );
}
