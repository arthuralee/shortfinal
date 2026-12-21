import {
  representativeAppearance,
  requireAppearance,
  type Appearance,
} from '../../../aircraft/catalog.ts';
import overrides from './day-appearance-overrides.json' with { type: 'json' };

// Only operation-specific variants that differ from the catalog default.
const variants: Record<number, Appearance> = overrides;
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
    (Object.hasOwn(variants, operation)
      ? requireAppearance(type, variants[operation])
      : undefined) ??
    representativeAppearance(type, carrier) ??
    representativeAppearance(standIn[type]);
  if (!appearance) throw new Error('Missing aircraft model for ' + type);
  return appearance;
}
