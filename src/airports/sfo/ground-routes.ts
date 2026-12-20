import type { GroundNetwork } from '../types.ts';
import type { Point } from '../../simulation/types.ts';

// Simulation stands and centerlines traced against the checked-in NAIP apron
// and FAA surface geometry. Distances are metres east and south of the SFO origin.
const unitedPushback: Point = [-918, 722];
const jetBluePushback: Point = [-838, 550];
const apronMerge: Point = [-955, 795];
const limaSouth: Point = [-507, 1285];
const foxtrotBend: Point = [80, 314];

const alpha = ['toSouthA', 'A', 'A-south', 'A-to-A1'];
const perimeter = [...alpha, 'L2', 'L', 'limaNorth'];
const golf = ['gStart', 'gWest', 'g01L', 'gMid', 'g01R', 'gEast', 'limaNorth'];
const foxtrotEast = ['fWestEnd', 'f01L', 'fMid', 'f01R', 'fEast'];
const foxtrot = ['gStart', 'fWest', ...foxtrotEast];
const foxtrotHold: Point = [510.28, 579.9];
const charlie = ['F-south', 'F-to-C', 'C28L'];

// Apron positions are representative (not surveyed individual gate centers).
// Shared connectors preserve the same runway crossing and hold-short segments.
const fJoin: Point = [-493, 48];
const dJoin: Point = [-610, 135];
const northToE = 'F-short-to-E';
const northDepartures = (
  toE: string[],
): GroundNetwork['stands'][string]['departures'] => ({
  '01L': [[...toE, 'E-to-D', 'D-to-C', 'gStart', 'G-to-M']],
  '01R': [[...toE, 'E-to-D', 'D-to-C', 'jetBlueApron', ...alpha, 'A1']],
  '28L': [[...toE, 'E-to-F', ...foxtrotEast, 'F', 'F-to-hold']],
  '28R': [[...toE, 'E-to-F', ...foxtrotEast, 'F', ...charlie]],
});
const southDepartures = (
  toA: string[],
  toM: string[],
): GroundNetwork['stands'][string]['departures'] => ({
  '01L': [[...toM]],
  '01R': [[...toA, 'A-south', 'A-to-A1', 'A1']],
  '28L': [
    [...toA, 'A-south', 'A-to-A1', 'L2', 'L', 'limaNorth', 'F', 'F-to-hold'],
  ],
  '28R': [
    [...toA, 'A-south', 'A-to-A1', 'L2', 'L', 'limaNorth', 'F', ...charlie],
  ],
});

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
      [-831, 539],
      jetBluePushback,
    ],
    unitedApron: [unitedPushback, [-932, 749], apronMerge],
    jetBlueApron: [
      jetBluePushback,
      [-845, 570],
      [-855, 590],
      [-909, 700],
      apronMerge,
    ],
    toSouthA: [
      apronMerge,
      [-999, 876],
      [-1047, 945],
      [-1074, 991],
      [-1088, 1030],
    ],
    A: [
      [-1088, 1030],
      [-1090, 1087],
      [-1080, 1150],
    ],
    'A-south': [
      [-1080, 1150],
      [-1062, 1212],
      [-1058, 1250],
      [-1058, 1282],
      [-1050, 1302],
      [-1037, 1320],
      [-993, 1360],
    ],
    'A-to-A1': [
      [-993, 1360],
      [-942, 1401],
    ],
    L2: [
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
    ],
    limaNorth: [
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
    gStart: [
      [-838, 550],
      [-810, 543],
      [-780, 533],
      [-750, 525],
      [-722, 523],
    ],
    'G-to-M': [
      [-722, 523],
      [-671.35, 515.19],
    ],
    gWest: [
      [-722, 523],
      [-700, 530],
      [-677, 539],
      [-648, 550],
      [-629, 560],
    ],
    g01L: [
      [-629, 560],
      [-584, 581],
      [-543, 602],
      [-509, 615],
    ],
    gMid: [
      [-509, 615],
      [-481, 626],
      [-453, 630],
      [-437, 638],
      [-420, 654],
    ],
    g01R: [
      [-420, 654],
      [-387, 676],
      [-353, 695],
      [-322, 705],
      [-297, 706],
    ],
    gEast: [
      [-297, 706],
      [-274, 705],
      [-248, 699],
      [-225, 687],
      [-201, 675],
      [-172, 650],
      [-155, 620],
      [-145, 600],
    ],
    fWest: [
      [-722, 523],
      [-683, 507],
      [-661, 480],
      [-647, 454],
      [-623, 408],
      [-599, 362],
      [-573, 314],
      [-550, 278],
      [-527, 235],
      [-523, 212],
      [-524, 190],
      [-523, 160],
      [-514, 127],
      [-505, 98],
      [-506, 71],
      [-503, 55],
      fJoin,
    ],
    fWestEnd: [fJoin, [-473, 42], [-443, 55], [-409, 77], [-383, 91]],
    f01L: [
      [-383, 91],
      [-356, 104],
      [-314, 126],
      [-278, 137],
      [-263, 145],
    ],
    fMid: [
      [-263, 145],
      [-231, 158],
      [-199, 176],
      [-178, 187],
      [-168, 191],
    ],
    f01R: [
      [-168, 191],
      [-127, 210],
      [-91, 225],
      [-61, 243],
    ],
    fEast: [
      [-61, 243],
      [-34, 255],
      [-16, 269],
      [-12, 287],
      [-12, 303],
      [12, 316],
      [37, 315],
      [58, 310],
      [80, 314],
    ],
    // The northern apron spine was checked against the FAA pavement outline
    // and the July 2026 terminal overview, with traced NAIP apron leads.
    'G-to-F-long': [
      [-1735, -185],
      [-1660, -250],
      [-1620, -335],
      [-1550, -405],
      [-1460, -405],
    ],
    'F-long-to-short': [
      [-1460, -405],
      [-1365, -415],
      [-1285, -355],
      [-1205, -300],
      [-1200, -295],
    ],
    [northToE]: [
      [-1200, -295],
      [-1105, -265],
      [-1015, -225],
      [-930, -180],
      [-875, -130],
    ],
    'E-to-D': [
      [-875, -130],
      [-785, -90],
      [-695, -50],
      [-625, 15],
      [-605, 110],
      dJoin,
    ],
    'D-to-C': [
      dJoin,
      [-605, 230],
      [-665, 310],
      [-710, 395],
      [-740, 490],
      [-810, 550],
      jetBluePushback,
    ],
    'E-to-F': [
      [-875, -130],
      [-785, -95],
      [-700, -50],
      [-605, -25],
      [-525, 25],
      [-505, 45],
      fJoin,
    ],
    'D-to-F': [
      dJoin,
      [-605, 110],
      [-625, 15],
      [-605, -25],
      [-525, 25],
      [-505, 45],
      fJoin,
    ],
    'A-to-south': [
      [-1335, 765],
      [-1375, 850],
      [-1390, 905],
      [-1380, 935],
      [-1300, 995],
      [-1215, 1040],
    ],
    'A-west-to-A': [
      [-1215, 1040],
      [-1120, 1070],
      [-1070, 1130],
      [-1080, 1150],
    ],
    'A-west-to-M': [
      [-1215, 1040],
      [-1130, 1055],
      [-1088, 1030],
      [-995, 1015],
      [-940, 1010],
      [-899.4882259614437, 960.140558177309],
    ],
    'B-south-to-A': [
      [-1020, 920],
      [-1035, 975],
      [-1057, 1040],
      [-1070, 1100],
      [-1080, 1150],
    ],
    'B-south-to-M': [
      [-1020, 920],
      [-980, 1010],
      [-940, 1010],
      [-899.4882259614437, 960.140558177309],
    ],
    'apron-to-M': [
      apronMerge,
      [-885, 865],
      [-875, 875],
      [-880, 930],
      [-885, 935],
      [-899.4882259614437, 960.140558177309],
    ],
    'A-pushback': [
      [-1425, 700],
      [-1385, 728],
      [-1335, 765],
    ],
    'B-south-pushback': [
      [-1060, 850],
      [-1040, 885],
      [-1020, 920],
    ],
    'D-pushback': [[-690, 130], [-650, 132], dJoin],
    'E-pushback': [
      [-950, -55],
      [-920, -83],
      [-875, -130],
    ],
    'F-long-pushback': [
      [-1440, -305],
      [-1448, -355],
      [-1460, -405],
    ],
    'F-short-pushback': [
      [-1205, -230],
      [-1200, -270],
      [-1200, -295],
    ],
    'G-pushback': [
      [-1790, -35],
      [-1770, -80],
      [-1750, -130],
      [-1735, -185],
    ],
    A1: [
      [-942, 1401],
      [-912, 1413],
      [-892, 1408],
      [-874, 1392],
      [-865, 1373],
      [-849, 1349],
      [-829, 1329],
      [-804, 1320],
      [-782.96, 1318.96],
    ],
    C28L: [
      [1234, 804],
      [1260, 766],
      [1279, 733],
      [1309, 694],
    ],
    'F-to-hold': [[479, 565], foxtrotHold],
    'F-south': [
      [479, 565],
      foxtrotHold,
      [687, 673],
      [864, 767],
      [952, 814],
      [978, 824],
      [1014, 845],
      [1052, 871],
      [1084, 891],
    ],
    'F-to-C': [
      [1084, 891],
      [1119, 899],
      [1154, 896],
      [1183, 881],
      [1205, 857],
      [1221, 832],
      [1234, 804],
    ],
  },
  crossings: {
    g01L: '01L',
    g01R: '01R',
    f01L: '01L',
    f01R: '01R',
    C28L: '28L',
  },
  staging: {
    '01R': ['A-to-A1', 'A1'],
    '28R': ['F-to-C', 'C28L'],
  },
  stands: {
    'concourse-a': {
      pushback: 'A-pushback',
      departures: southDepartures(
        ['A-to-south', 'A-west-to-A'],
        ['A-to-south', 'A-west-to-M'],
      ),
    },
    'concourse-b-north': {
      pushback: 'unitedPushback',
      departures: {
        '01L': [['unitedApron', 'apron-to-M']],
        '01R': [['unitedApron', ...alpha, 'A1']],
        '28L': [['unitedApron', ...perimeter, 'F', 'F-to-hold']],
        '28R': [['unitedApron', ...perimeter, 'F', ...charlie]],
      },
    },
    'concourse-b-south': {
      pushback: 'B-south-pushback',
      departures: southDepartures(['B-south-to-A'], ['B-south-to-M']),
    },
    'concourse-d': {
      pushback: 'D-pushback',
      departures: {
        '01L': [['D-to-C', 'gStart', 'G-to-M']],
        '01R': [['D-to-C', 'jetBlueApron', ...alpha, 'A1']],
        '28L': [['D-to-F', ...foxtrotEast, 'F', 'F-to-hold']],
        '28R': [['D-to-F', ...foxtrotEast, 'F', ...charlie]],
      },
    },
    'concourse-e': { pushback: 'E-pushback', departures: northDepartures([]) },
    'concourse-f-long': {
      pushback: 'F-long-pushback',
      departures: northDepartures(['F-long-to-short', northToE]),
    },
    'concourse-f-short': {
      pushback: 'F-short-pushback',
      departures: northDepartures([northToE]),
    },
    'concourse-g': {
      pushback: 'G-pushback',
      departures: northDepartures(['G-to-F-long', 'F-long-to-short', northToE]),
    },

    // United's international Practice flight keeps the perimeter route.
    'united-stand': {
      pushback: 'unitedPushback',
      departures: {
        '01R': [['unitedApron', ...alpha, 'A1']],
        '28L': [['unitedApron', ...perimeter, 'F', 'F-to-hold']],
        '28R': [['unitedApron', ...perimeter, 'F', ...charlie]],
      },
    },
    'jetblue-stand': {
      pushback: 'jetBluePushback',
      departures: {
        '01L': [['gStart', 'G-to-M']],
        '01R': [['jetBlueApron', ...alpha, 'A1']],
        '28L': [
          [...golf, 'F', 'F-to-hold'],
          [...foxtrot, 'F', 'F-to-hold'],
          ['jetBlueApron', ...perimeter, 'F', 'F-to-hold'],
        ],
        '28R': [
          [...golf, 'F', ...charlie],
          [...foxtrot, 'F', ...charlie],
          ['jetBlueApron', ...perimeter, 'F', ...charlie],
        ],
      },
    },
  },
};

// The C apron stand shares the existing Practice geometry, not its airline name.
SFO_GROUND.stands['concourse-c'] = SFO_GROUND.stands['jetblue-stand'];
