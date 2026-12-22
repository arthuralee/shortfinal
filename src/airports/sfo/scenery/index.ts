import type { AirportScenery } from '../../../render/scenery.ts';
import { renderTerminals } from './terrain/sfo-roofs.ts';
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
  field: drawSfoField,
  radarTerrain: drawSfoRadarTerrain,
  radar: drawSfoRadar,
  world: async (scene, renderer, airport) =>
    (await import('./world.ts')).buildSfoWorld(scene, renderer, airport),
} satisfies AirportScenery;
