import { SFO_TERMINALS } from './sfo-terminals.ts';
import { SFO_FAA_TERMINALS } from './sfo-faa-footprints.ts';
export const renderTerminals = [
  ...SFO_FAA_TERMINALS,
  ...SFO_TERMINALS.filter((b) => b.name.includes('parking')),
];
export const SFO_ROOF = {
  url: '/terrain/sfo-terminal-roofs.webp',
  xMin: -1940,
  xMax: -660,
  zMin: -350,
  zMax: 930,
};
