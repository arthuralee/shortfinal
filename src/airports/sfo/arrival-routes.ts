import type { Point } from '../../simulation/types.ts';
import type { GroundNetwork } from '../types.ts';
import { bravoB5, sfoSegments } from './ground-segments.ts';

// World-coordinate continuations of the runway-local taxi exit tails.
const exitLeftE: Point = [-783.17, -193.56];
const exitRightT: Point = [-986.79, -300.7];
const exitLeftT: Point = [-1004.63, -309.56];
const exitRightD: Point = [-1074.26, -349.2];
const exitLeftD: Point = [-1107.59, -365.15];
const bravoK: Point = [-1139, -382];
const bravoB1: Point = [-1450, -526];
const alphaK = sfoSegments['F-short-to-E'][0];
const fLongRamp = sfoSegments['F-long-pushback'].at(-1)!;
const gRamp: Point = [-1743, -185];

// Bravo carries arrivals westbound. K rejoins Alpha eastbound for the terminal
// loop, while B1 and B5 give F and G direct access from Bravo.
export const sfoArrivalSegments: GroundNetwork['segments'] = {
  'B-after-28L-E': [exitLeftE, [-850, -229], [-920, -266], exitRightT],
  'B-after-28R-T': [exitRightT, exitLeftT],
  'B-after-28L-T': [exitLeftT, exitRightD],
  'B-after-28R-D': [exitRightD, exitLeftD],
  'B-after-28L-D': [exitLeftD, bravoK],
  'B-K-to-A': [
    bravoK,
    [-1155, -385],
    [-1169, -380],
    [-1181, -369],
    [-1191, -350],
    [-1199, -332],
    [-1207, -315],
    [-1208, -305],
    [-1204, -299],
    alphaK,
  ],
  'B-K-to-B1': [
    bravoK,
    [-1181, -405],
    [-1250, -440],
    [-1315, -474],
    [-1374, -502],
    [-1420, -522],
    bravoB1,
  ],
  'B1-to-F-long': [
    bravoB1,
    [-1470, -511],
    [-1482, -491],
    [-1478, -462],
    [-1468, -429],
    fLongRamp,
  ],
  'B1-to-B5': [
    bravoB1,
    [-1490, -527],
    [-1530, -517],
    [-1565, -506],
    [-1600, -491],
    [-1632, -474],
    [-1657, -453],
    [-1679, -418],
    [-1708, -365],
    [-1737, -311],
    [-1762, -266],
    bravoB5,
    [-1801, -199],
    [-1804, -187],
    [-1792, -176],
    [-1775, -174],
    [-1758, -179],
    gRamp,
  ],
  'C-arrival': [
    sfoSegments['D-to-C'].at(-1)!,
    [-761, 513],
    [-782, 531],
    [-802, 539],
    [-819, 539],
    [-833, 534],
    [-841, 522],
    sfoSegments.jetBluePushback[2],
  ],
  'Y-to-B-north': [
    sfoSegments['Y-to-apron'][0],
    [-916, 713],
    sfoSegments.unitedPushback.at(-1)!,
  ],
  'A-join-to-A-west': sfoSegments['A-west-to-A-join'].toReversed(),
  'M1-to-M5': sfoSegments['A-to-south'].toReversed(),
  'park-A': sfoSegments['A-pushback'].toReversed(),
  'park-B-north': sfoSegments.unitedPushback.toReversed(),
  'park-B-south': [
    sfoSegments.toSouthA[0],
    [-1005, 884],
    [-1014, 894],
    [-1025, 895],
    [-1038, 889],
    ...sfoSegments['B-south-pushback'].slice(0, 2).toReversed(),
  ],
  'park-C': sfoSegments.jetBluePushback.slice(0, 3).toReversed(),
  'park-D': [
    sfoSegments['D-pushback'].at(-1)!,
    [-617, 141],
    [-629, 143],
    sfoSegments['D-pushback'][1],
    sfoSegments['D-pushback'][0],
  ],
  'park-E': [
    sfoSegments['E-pushback'].at(-1)!,
    [-875, -115],
    [-880, -103],
    [-895, -94],
    ...sfoSegments['E-pushback'].slice(0, 2).toReversed(),
  ],
  'park-F-long': sfoSegments['F-long-pushback'].toReversed(),
  'park-F-short': sfoSegments['F-short-pushback'].toReversed(),
  'park-G': [
    gRamp,
    [-1735, -181],
    [-1731, -176],
    ...sfoSegments['G-pushback'].slice(0, -2).toReversed(),
  ],
};

const toEcho = ['B-K-to-A', 'F-short-to-E'];
const toDelta = [...toEcho, 'E-to-delta-fork', 'delta-south'];
const toCharlie = [...toDelta, 'D-to-C'];
const toYankee = [...toCharlie, 'C-to-apron', 'jetBlueApron'];
const toBravoSouth = [...toYankee, 'Y-to-apron', 'Y-to-B-south'];

function fromBravo(feed: string[]) {
  return {
    'concourse-a': [
      ...feed,
      ...toBravoSouth,
      'toSouthA',
      'A-join-to-A-west',
      'M1-to-M5',
      'park-A',
    ],
    'concourse-b-north': [...feed, ...toYankee, 'Y-to-B-north', 'park-B-north'],
    'concourse-b-south': [...feed, ...toBravoSouth, 'park-B-south'],
    'concourse-c': [...feed, ...toCharlie, 'C-arrival', 'park-C'],
    'concourse-d': [...feed, ...toDelta, 'park-D'],
    'concourse-e': [...feed, ...toEcho, 'park-E'],
    'concourse-f-long': [...feed, 'B-K-to-B1', 'B1-to-F-long', 'park-F-long'],
    'concourse-f-short': [...feed, 'B-K-to-A', 'park-F-short'],
    'concourse-g': [...feed, 'B-K-to-B1', 'B1-to-B5', 'park-G'],
  };
}

const fromLeftD = ['B-after-28L-D'];
const fromRightD = ['B-after-28R-D', ...fromLeftD];
const fromLeftT = ['B-after-28L-T', ...fromRightD];
const fromRightT = ['B-after-28R-T', ...fromLeftT];

export const sfoArrivals: GroundNetwork['arrivals'] = {
  '28L': {
    E: fromBravo(['B-after-28L-E', ...fromRightT]),
    T: fromBravo(fromLeftT),
    D: fromBravo(fromLeftD),
  },
  '28R': {
    T: fromBravo(fromRightT),
    D: fromBravo(fromRightD),
  },
};
