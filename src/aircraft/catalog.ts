import definitions from '#content/aircraft';

export interface Appearance {
  equipment: string;
  livery?: string;
}

interface Equipment {
  uv: string;
  variant?: string;
  shape?: string;
}

interface Livery {
  scheme: string;
  uv: string;
  recipe?: string;
}

interface LegacyModel {
  name: string;
  operator: string;
  carrier: string;
}

export interface AircraftDefinition {
  type: string;
  airframe: string;
  profile?: string;
  equipment?: Record<string, Equipment>;
  liveries?: Record<string, Livery>;
  legacyModels?: Record<string, LegacyModel>;
}

const types = new Map<string, AircraftDefinition>();
export const equipment: Record<string, Equipment & { type: string }> =
  Object.create(null);
export const liveries: Record<string, Livery> = Object.create(null);
export const legacyModels: Record<string, LegacyModel & { type: string }> =
  Object.create(null);

function add<T>(catalog: Record<string, T>, id: string, definition: T) {
  if (Object.hasOwn(catalog, id))
    throw new Error('Duplicate aircraft asset ' + id);
  catalog[id] = definition;
}

for (const definition of definitions) {
  const { type } = definition;
  if (types.has(type)) throw new Error('Duplicate aircraft type ' + type);
  types.set(type, definition);
  for (const [id, mesh] of Object.entries(definition.equipment ?? {})) {
    add(equipment, id, { ...mesh, type });
  }
  for (const [id, paint] of Object.entries(definition.liveries ?? {})) {
    add(liveries, id, paint);
  }
  for (const [id, model] of Object.entries(definition.legacyModels ?? {})) {
    add(legacyModels, id, { ...model, type });
  }
}

export const airframeFor = (type: string) =>
  types.get(type)?.airframe ?? 'narrow';
export const drawingProfileFor = (type: string) => types.get(type)?.profile;

export const equipmentUrl = (id: string) => `/models/equipment/${id}.glb`;
export const legacyModelUrl = (id: string) => `/models/${id}.glb`;
export const liveryUrl = (id: string) => `/models/liveries/${id}.webp`;

export function representativeAppearance(
  type: string,
  scheme?: string,
): Appearance | undefined {
  const definition = types.get(type);
  if (!definition) return;
  const meshIds = Object.keys(definition.equipment ?? {}).sort();
  if (!meshIds.length) return;
  if (scheme) {
    const paintIds = Object.keys(definition.liveries ?? {}).sort();
    for (const id of meshIds) {
      const livery = paintIds.find(
        (paint) =>
          liveries[paint].scheme === scheme &&
          liveries[paint].uv === equipment[id].uv,
      );
      if (livery) return { equipment: id, livery };
    }
  }
  return { equipment: meshIds[0] };
}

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
