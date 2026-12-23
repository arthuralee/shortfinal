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
const bravoB4: Point = [-1762, -266];
const deltaApron: Point = [-987, -261];
const alphaK = sfoSegments['F-short-to-A-D'][0];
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
  'B-28R-T-to-D': [
    exitRightT,
    [-995, -301],
    [-1000, -294],
    [-997, -283],
    [-990, -273],
    deltaApron,
  ],
  'B-28L-T-to-D': [
    exitLeftT,
    [-1012, -310],
    [-1013, -302],
    [-1007, -292],
    [-997, -282],
    [-991, -273],
    deltaApron,
  ],
  'D-to-A': [
    deltaApron,
    [-978, -246],
    [-971, -232],
    [-962, -217],
    [-949, -203],
    sfoSegments['A-D-to-E'][0],
  ],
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
  'B1-to-B4': [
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
    bravoB4,
  ],
  'B4-to-B5': [bravoB4, bravoB5],
  'B5-to-G': [
    bravoB5,
    [-1801, -199],
    [-1804, -187],
    [-1792, -176],
    [-1775, -174],
    [-1758, -179],
    gRamp,
  ],
  'B4-to-G': [
    bravoB4,
    [-1762, -253],
    [-1755, -240],
    [-1748, -231],
    [-1736, -226],
    [-1726, -219],
    [-1725, -208],
    [-1728, -199],
    [-1732, -194],
    [-1742, -191],
    gRamp,
  ],
  'B5-to-alpha': [gRamp, sfoSegments['G-to-F-long'][0]],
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
  'M1-to-M4': sfoSegments['A-to-south'].toReversed(),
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

export const sfoArrivals: GroundNetwork['arrivals'] = {
  '28L': {
    E: ['B-after-28L-E'],
    T: ['B-after-28L-T', 'B-28L-T-to-D'],
    D: ['B-after-28L-D'],
  },
  '28R': {
    T: ['B-after-28R-T', 'B-28R-T-to-D'],
    D: ['B-after-28R-D'],
  },
};
