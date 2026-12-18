import { requireAppearance } from './fleet.ts';
import hour from './data/sfo-busy-hour.json' with { type: 'json' };
import assignments from './data/sfo-bank-assets.json' with { type: 'json' };
import type { TrafficSeed } from './types.ts';

export const BANK_MODE = 'sfoHistorical';
export const BANK_START = hour.start - 180;
export const BANK_DURATION = hour.end + 180 - BANK_START;
export const BANK_DATE = hour.date;
export const CHECK_IN = 6.5 * 1852;
export const APPROACH_SPEED = 64;
export const bankAssets = assignments;

export const bankFlights = hour.operations
  .map((op) => {
    const id = op.carrier + ' ' + op.flight.slice(op.carrier.length);
    const { flight, operation, second, arrival, type, remote, runway } = op;
    const due =
      second - BANK_START - (arrival ? CHECK_IN / APPROACH_SPEED : 90);
    const seed: TrafficSeed = [id, runway, due];
    return {
      seed,
      strip: {
        flight,
        operation,
        second,
        arrival,
        type,
        appearance: requireAppearance(type, assignments[flight]),
        from: arrival ? remote : 'SFO',
        to: arrival ? 'SFO' : remote,
        scheduledLocal: new Date(second * 1000).toISOString().slice(11, 16),
        scheduledOrder: second,
        airframe: /^(A3[358]|B7[4678])/.test(type) ? 'widebody' : 'narrow',
        color: '#76a5f7',
      },
    };
  })
  .sort((a, b) => a.seed[2] - b.seed[2]);
export const bankFleet = Object.fromEntries(
  bankFlights.map(({ seed, strip }) => [seed[0], strip]),
);
