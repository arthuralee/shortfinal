import { sfo } from '../airport.ts';
import { requireAppearance } from '../../../game/fleet.ts';
import hour from './sfo-busy-hour.json' with { type: 'json' };
import assignments from './sfo-bank-assets.json' with { type: 'json' };
import type { ScenarioFlight } from '../../../game/scenario.ts';

export const BANK_MODE = 'sfoHistorical';
export const BANK_START = hour.start - 180;
export const BANK_DURATION = hour.end + 180 - BANK_START;
export const BANK_DATE = hour.date;
export const CHECK_IN = 6.5 * 1852;
export const APPROACH_SPEED = 64;
export const bankAssets = assignments;

export const bankFlights = hour.operations
  .map((op): ScenarioFlight => {
    const {
      flight,
      carrier,
      operation,
      second,
      arrival,
      type,
      remote,
      runway,
    } = op;
    const due =
      second - BANK_START - (arrival ? CHECK_IN / APPROACH_SPEED : 90);
    return {
      id: carrier + ' ' + flight.slice(carrier.length),
      rwy: runway,
      due,
      flight,
      operation,
      second,
      arrival,
      type,
      appearance: requireAppearance(type, assignments[flight]),
      from: arrival ? remote : sfo.code,
      to: arrival ? sfo.code : remote,
      scheduledLocal: new Date(second * 1000).toISOString().slice(11, 16),
      scheduledOrder: second,
      color: '#76a5f7',
    };
  })
  .sort((a, b) => a.due - b.due);
