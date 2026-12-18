import catalog from './data/fleet.json' with { type: 'json' };

export interface Appearance {
  equipment: string;
  livery?: string;
}
export const equipment: Record<
  string,
  { type: string; uv: string; variant?: string }
> = catalog.equipment;
export const liveries: Record<string, { scheme: string; uv: string }> =
  catalog.liveries;

// A missing airframe is an error. Unknown, absent or incompatible paint
// means an unpainted airframe, never the paint of another operator.
export function resolveAppearance({
  equipment: id,
  livery,
}: Appearance): Appearance | null {
  if (!Object.hasOwn(equipment, id)) return null;
  return livery &&
    Object.hasOwn(liveries, livery) &&
    liveries[livery].uv === equipment[id].uv
    ? { equipment: id, livery }
    : { equipment: id };
}
export function requireAppearance(type: string, asset: Appearance): Appearance {
  const resolved = asset && resolveAppearance(asset);
  if (!resolved?.livery || equipment[resolved.equipment].type !== type)
    throw new Error('Invalid aircraft assignment for ' + type);
  return resolved;
}
