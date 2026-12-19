import type { GroundNetwork } from '../types.ts';
import type { Point } from '../../game/types.ts';

// Simulation stands and centerlines traced against the checked-in NAIP apron
// and FAA surface geometry. Distances are metres east and south of the SFO origin.
const unitedPushback: Point = [-918, 722];
const jetBluePushback: Point = [-808, 545];
const apronMerge: Point = [-955, 795];
const limaSouth: Point = [-507, 1285];
const foxtrotBend: Point = [80, 314];

export const SFO_GROUND: GroundNetwork = {
  segments: {
    unitedPushback: [
      [-997, 721],
      [-966, 737],
      [-950, 743],
      [-936, 742],
      [-926, 735],
      unitedPushback,
    ],
    jetBluePushback: [
      [-895, 467],
      [-868, 480],
      [-843, 501],
      [-830, 528],
      [-827, 540],
      [-818, 548],
      jetBluePushback,
    ],
    unitedApron: [unitedPushback, [-932, 749], apronMerge],
    jetBlueApron: [
      jetBluePushback,
      [-829, 553],
      [-844, 570],
      [-855, 590],
      [-909, 700],
      apronMerge,
    ],
    southPerimeter: [
      apronMerge,
      [-999, 876],
      [-1047, 945],
      [-1074, 991],
      [-1088, 1030],
      [-1090, 1087],
      [-1080, 1150],
      [-1062, 1212],
      [-1058, 1250],
      [-1058, 1282],
      [-1050, 1302],
      [-1037, 1320],
      [-993, 1360],
      [-942, 1401],
      [-898, 1444],
      [-854, 1475],
      [-826, 1490],
      [-799, 1500],
      [-778, 1506],
      [-754, 1508],
      [-725, 1505],
      [-685, 1498],
      [-657, 1492],
      [-630, 1485],
      [-613, 1474],
      [-602, 1461],
      [-592, 1440],
      [-582, 1415],
      [-551, 1368],
      limaSouth,
    ],
    L: [
      limaSouth,
      [-473, 1212],
      [-453, 1180],
      [-355, 1000],
      [-279, 850],
      [-210.8, 725.8],
      [-145, 600],
      [-96, 505],
      [-60, 430],
      [-35, 390],
      [-17, 361],
      [-2, 341],
      [17, 325],
      [37, 315],
      [58, 310],
      foxtrotBend,
    ],
    F: [
      foxtrotBend,
      [110, 328],
      [150, 343],
      [200, 363],
      [250, 390],
      [300, 419],
      [332, 440],
      [356, 459],
      [400, 497],
      [432, 527],
      [456, 549],
      [479, 565],
    ],
  },
  stands: {
    'united-stand': {
      pushback: 'unitedPushback',
      departures: { '28L': ['unitedApron', 'southPerimeter', 'L', 'F'] },
    },
    'jetblue-stand': {
      pushback: 'jetBluePushback',
      departures: { '28L': ['jetBlueApron', 'southPerimeter', 'L', 'F'] },
    },
  },
};
