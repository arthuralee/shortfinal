import {
  airframeFor,
  equipment,
  equipmentUrl,
  liveries,
  liveryUrl,
} from '../aircraft/catalog.ts';
import type { Aircraft } from '../simulation/types.ts';

export interface WorkbenchAircraft extends Pick<
  Aircraft,
  'id' | 'airframe' | 'type'
> {
  appearance: import('../aircraft/catalog.ts').Appearance;
  embedded?: boolean;
  carrier: string;
  name: string;
  code: string;
  key: string;
  url: string;
  textureUrl?: string;
}

const modular = Object.entries(equipment).flatMap<WorkbenchAircraft>(
  ([model, { type, variant, uv, embedded }]) => {
    const base = {
      code: variant ? `${type} · ${variant}` : type,
      type,
      airframe: airframeFor(type),
      url: equipmentUrl(model),
    };
    if (embedded)
      return [
        {
          ...base,
          id: embedded.operator,
          name: embedded.name,
          carrier: embedded.carrier,
          key: model,
          appearance: { equipment: model },
          embedded: true,
        },
      ];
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
  ...modular.sort(
    (a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code),
  ),
];
