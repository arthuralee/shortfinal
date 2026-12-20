import {
  airframeFor,
  equipment,
  equipmentUrl,
  legacyModels,
  legacyModelUrl,
  liveries,
  liveryUrl,
} from '../aircraft/catalog.ts';
import type { Aircraft } from '../simulation/types.ts';

export interface WorkbenchAircraft extends Aircraft {
  carrier: string;
  name: string;
  code: string;
  key: string;
  url: string;
  textureUrl?: string;
}

const pose = {
  x: 0,
  y: 0,
  z: 0,
  heading: 0,
  spd: 0,
  groundSpeed: 0,
  phase: 'gate',
  color: '#76a5f7',
};

const originals = Object.entries(legacyModels).map(([legacyModel, model]) => ({
  ...pose,
  id: model.operator,
  carrier: model.carrier,
  name: model.name,
  type: model.type,
  code: model.type,
  airframe: airframeFor(model.type),
  legacyModel,
  key: legacyModel,
  url: legacyModelUrl(legacyModel),
}));

const modular = Object.entries(equipment).flatMap(
  ([model, { type, variant, uv }]) => {
    const base = {
      ...pose,
      code: variant ? `${type} · ${variant}` : type,
      type,
      airframe: airframeFor(type),
      url: equipmentUrl(model),
    };
    return [
      {
        ...base,
        id: 'NEUTRAL',
        key: model,
        name: `${type} · Unpainted`,
        carrier: 'Unpainted',
        appearance: { equipment: model },
      },
      ...Object.entries(liveries)
        .filter(([, paint]) => paint.uv === uv)
        .map(([livery, { scheme }]) => ({
          ...base,
          id: scheme,
          key: `${model}--${livery}`,
          name: `${type} · ${scheme}`,
          carrier: scheme,
          appearance: { equipment: model, livery },
          textureUrl: liveryUrl(livery),
        })),
    ];
  },
);

export const fleet: WorkbenchAircraft[] = [
  ...originals,
  ...modular.sort(
    (a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code),
  ),
];
