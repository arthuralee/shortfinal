import type { AirportScenery } from '../../../render/scenery.ts';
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
  field: drawSfoField,
  radarTerrain: drawSfoRadarTerrain,
  radar: drawSfoRadar,
  world: async (scene, renderer, airport) =>
    (await import('./world.ts')).buildSfoWorld(scene, renderer, airport),
} satisfies AirportScenery;
