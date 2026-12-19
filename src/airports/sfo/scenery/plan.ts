import { sfo } from '../airport.ts';
import type { AirportPlanArt } from '../../../debug/airport-art.ts';
import { SFO_AIRFIELD_UPDATE } from './terrain/sfo-airfield-update.ts';
import { SFO_DETAIL } from './terrain/sfo-detail.ts';
import { SFO_TAXI_LABELS, SFO_TAXI_PAVEMENT } from './terrain/sfo-pavement.ts';
import { renderTerminals, SFO_ROOF } from './terrain/sfo-roofs.ts';
import { SFO_ORTHO } from './terrain/sfo-terrain.ts';

export default {
  airport: sfo,
  tiles: [
    { ...SFO_ORTHO[0], label: 'Northwest aerial tile', layer: 'aerial' },
    { ...SFO_ORTHO[1], label: 'Airfield aerial tile', layer: 'aerial' },
    { ...SFO_DETAIL[0], label: 'Terminal apron', layer: 'detail' },
    { ...SFO_DETAIL[1], label: 'Runway 28 thresholds', layer: 'detail' },
    { ...SFO_DETAIL[2], label: 'Runway intersection', layer: 'detail' },
    {
      ...SFO_AIRFIELD_UPDATE,
      label: 'Airfield imagery update',
      layer: 'detail',
    },
    {
      ...SFO_ROOF,
      label: 'Terminal roofs',
      layer: 'roofs',
      mask: renderTerminals.flatMap((terminal) => [
        terminal.footprint,
        ...(terminal.holes ?? []),
      ]),
    },
  ],
  pavement: SFO_TAXI_PAVEMENT,
  taxiLabels: SFO_TAXI_LABELS,
} satisfies AirportPlanArt;
