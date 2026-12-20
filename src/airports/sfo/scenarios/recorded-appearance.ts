import {
  representativeAppearance,
  requireAppearance,
  type Appearance,
} from '../../../aircraft/catalog.ts';
import hour from './sfo-busy-hour.json' with { type: 'json' };
import assignments from './sfo-bank-assets.json' with { type: 'json' };

const verified = new Map<number, Appearance>();
for (const { operation, flight, type } of hour.operations) {
  verified.set(operation, requireAppearance(type, assignments[flight]));
}

const standIn: Record<string, string> = {
  A21N: 'A321',
  A332: 'A333',
  A35K: 'A359',
  B744: 'B748',
  B762: 'B763',
  B77W: 'B772',
  B78X: 'B789',
  BCS3: 'A319',
  CRJ9: 'CRJ2',
  E295: 'E75L',
};

export function recordedAppearance(
  operation: number,
  carrier: string,
  type: string,
) {
  const appearance =
    verified.get(operation) ??
    representativeAppearance(type, carrier) ??
    representativeAppearance(standIn[type]);
  if (!appearance) throw new Error('Missing aircraft model for ' + type);
  return appearance;
}
