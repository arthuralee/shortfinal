import { requireAppearance, type Appearance } from '../../../game/fleet.ts';
import hour from './sfo-busy-hour.json' with { type: 'json' };
import assignments from './sfo-bank-assets.json' with { type: 'json' };

const byFlight = new Map<string, Appearance>();
const byCarrier = new Map<string, Appearance>();
for (const { flight, carrier, type } of hour.operations) {
  const appearance = requireAppearance(type, assignments[flight]);
  byFlight.set(flight + '/' + type, appearance);
  byCarrier.set(carrier + '/' + type, appearance);
}

export function recordedAppearance(
  flight: string,
  carrier: string,
  type: string,
) {
  return (
    byFlight.get(flight + '/' + type) ?? byCarrier.get(carrier + '/' + type)
  );
}
