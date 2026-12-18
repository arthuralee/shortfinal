import { equipment, liveries } from '../game/fleet.ts';
import type { Aircraft } from '../game/types.ts';
import { bank } from '../game/sfo-config.ts';

export interface WorkbenchAircraft extends Aircraft {
  carrier: string;
  name: string;
  code: string;
  key: string;
  url: string;
  textureUrl?: string;
}

const legacy = [
  [
    'UNITED 234',
    'United Airlines',
    'Boeing 787-9',
    'B789',
    'widebody',
    'united-b787',
  ],
  [
    'UNITED 413',
    'United Airlines',
    'Boeing 737',
    'B737',
    'narrow',
    'united-b737',
  ],
  [
    'SINGAPORE 32',
    'Singapore Airlines',
    'Airbus A350-900',
    'A359',
    'widebody',
    'singapore-a350',
  ],
  ['JETBLUE 2634', 'JetBlue', 'Airbus A320', 'A320', 'narrow', 'jetblue-a320'],
].map(([id, carrier, name, code, airframe, legacyModel]) => ({
  id,
  carrier,
  name,
  code,
  airframe,
  legacyModel,
  key: legacyModel,
  url: `/models/${legacyModel}.glb`,
}));

const assigned = new Map<string, WorkbenchAircraft>();
for (const [id, flight] of Object.entries(bank.fleet)) {
  const { appearance } = flight;
  if (!appearance?.livery) continue;
  const { equipment: model, livery } = appearance;
  const key = `${model}--${livery}`;
  if (assigned.has(key)) continue;
  const { type, variant } = equipment[model];
  assigned.set(key, {
    ...flight,
    id,
    key,
    name: `${type} · ${liveries[livery].scheme}`,
    carrier: id.split(' ')[0],
    code: variant ? `${type} · ${variant}` : type,
    url: `/models/equipment/${model}.glb`,
    textureUrl: `/models/liveries/${livery}.webp`,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    spd: 0,
    groundSpeed: 0,
    phase: 'gate',
  });
}

export const fleet: WorkbenchAircraft[] = [
  ...legacy.map((plane) => ({
    ...plane,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    spd: 0,
    groundSpeed: 0,
    phase: 'gate',
    color: '#76a5f7',
  })),
  ...[...assigned.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code),
  ),
];
