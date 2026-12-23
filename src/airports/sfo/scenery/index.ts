import type { AirportScenery } from '../../../render/scenery.ts';
import { renderTerminals } from './terrain/sfo-roofs.ts';
import {
  SFO_TAXI_LABELS,
  SFO_APRON_PAVEMENT,
  SFO_TAXI_PAVEMENT,
} from './terrain/sfo-pavement.ts';
import { sfo } from '../airport.ts';
import {
  drawSfoField,
  drawSfoRadar,
  drawSfoRadarTerrain,
  sfoTowerArt,
} from './field.ts';

export default {
  airport: sfo,
  ...sfoTowerArt,
  buildings: renderTerminals,
  surface: {
    taxiways: SFO_TAXI_PAVEMENT,
    aprons: SFO_APRON_PAVEMENT,
    labels: SFO_TAXI_LABELS,
  },
  field: drawSfoField,
  radarTerrain: drawSfoRadarTerrain,
  radar: drawSfoRadar,
  world: async (scene, renderer, airport) =>
    (await import('./world.ts')).buildSfoWorld(scene, renderer, airport),
} satisfies AirportScenery;
