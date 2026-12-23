import { sfoTurns } from './ground-turns.ts';
import type { GroundNetwork } from '../types.ts';
import { sfoArrivals, sfoArrivalSegments } from './arrival-routes.ts';
import { sfoSegments } from './ground-segments.ts';

const alpha = ['Y-to-B-south', 'toSouthA', 'A', 'A-south', 'A-to-A1'];
const charlieApron = ['jetBlueApron', 'Y-to-apron'];
const perimeter = [...alpha, 'L2', 'L', 'limaNorth'];
const golf = ['gStart', 'gWest', 'g01L', 'gMid', 'g01R', 'gEast', 'limaNorth'];
const foxtrotEast = ['fWestEnd', 'f01L', 'fMid', 'f01R', 'fEast'];
const foxtrot = ['gStart', 'fWest', ...foxtrotEast];
const charlie = ['F-to-hold', 'F-south', 'F-to-C', 'C28L'];
const toPerimeter = [
  'D-to-C',
  'C-to-apron',
  ...charlieApron,
  ...perimeter,
  'F',
];
const southLabels = {
  '01L': ['M'],
  '01R': ['A A1'],
  '28L': ['A via L'],
  '28R': ['A L C'],
};
const northLabels = {
  '01L': ['D C G M'],
  '01R': ['D C A A1'],
  '28L': ['F', 'D C A L'],
  '28R': ['F C', 'D C A L C'],
};

const northToE = 'F-short-to-E';
const northDepartures = (
  toE: string[],
): GroundNetwork['stands'][string]['departures'] => ({
  '01L': [
    [...toE, 'E-to-delta-fork', 'delta-south', 'D-to-C', 'C-to-G', 'G-to-M'],
  ],
  '01R': [
    [
      ...toE,
      'E-to-delta-fork',
      'delta-south',
      'D-to-C',
      'C-to-apron',
      ...charlieApron,
      ...alpha,
      'A1',
    ],
  ],
  '28L': [
    [
      ...toE,
      'E-to-north-fork',
      'north-fork-to-F',
      ...foxtrotEast,
      'F',
      'F-to-hold',
    ],
    [...toE, 'E-to-delta-fork', 'delta-south', ...toPerimeter, 'F-to-hold'],
  ],
  '28R': [
    [
      ...toE,
      'E-to-north-fork',
      'north-fork-to-F',
      ...foxtrotEast,
      'F',
      ...charlie,
    ],
    [...toE, 'E-to-delta-fork', 'delta-south', ...toPerimeter, ...charlie],
  ],
});
const southDepartures = (
  toA: string[],
  toM: string[],
): GroundNetwork['stands'][string]['departures'] => ({
  '01L': [[...toM, 'M-to-01L']],
  '01R': [[...toA, 'A-south', 'A-to-A1', 'A1']],
  '28L': [
    [...toA, 'A-south', 'A-to-A1', 'L2', 'L', 'limaNorth', 'F', 'F-to-hold'],
  ],
  '28R': [
    [...toA, 'A-south', 'A-to-A1', 'L2', 'L', 'limaNorth', 'F', ...charlie],
  ],
});

const concourseC: GroundNetwork['stands'][string] = {
  pushback: 'jetBluePushback',
  departureLabels: {
    '01L': ['G M'],
    '01R': ['A A1'],
    '28L': ['G', 'F', 'A via L'],
    '28R': ['G', 'F', 'A via L'],
  },
  departures: {
    '01L': [['gStart', 'G-to-M']],
    '01R': [[...charlieApron, ...alpha, 'A1']],
    '28L': [
      [...golf, 'F', 'F-to-hold'],
      [...foxtrot, 'F', 'F-to-hold'],
      [...charlieApron, ...perimeter, 'F', 'F-to-hold'],
    ],
    '28R': [
      [...golf, 'F', ...charlie],
      [...foxtrot, 'F', ...charlie],
      [...charlieApron, ...perimeter, 'F', ...charlie],
    ],
  },
};

export const SFO_GROUND: GroundNetwork = {
  segments: { ...sfoSegments, ...sfoArrivalSegments },
  turns: sfoTurns,
  arrivals: sfoArrivals,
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
      departureLabels: southLabels,
      departures: southDepartures(
        ['A-to-south', 'A-west-to-A'],
        ['A-to-south', 'A-west-to-A-join', 'A-west-to-M'],
      ),
    },
    'concourse-b-north': {
      pushback: 'unitedPushback',
      departureLabels: southLabels,
      departures: {
        '01L': [['unitedApron', 'apron-to-M']],
        '01R': [['unitedApron', ...alpha, 'A1']],
        '28L': [['unitedApron', ...perimeter, 'F', 'F-to-hold']],
        '28R': [['unitedApron', ...perimeter, 'F', ...charlie]],
      },
    },
    'concourse-b-south': {
      pushback: 'B-south-pushback',
      departureLabels: southLabels,
      departures: southDepartures(['B-south-to-A'], ['B-south-to-M']),
    },
    'concourse-d': {
      pushback: 'D-pushback',
      departureLabels: {
        ...northLabels,
        '01L': ['C G M'],
        '01R': ['C A A1'],
        '28L': ['F', 'C A L'],
        '28R': ['F C', 'C A L C'],
      },
      departures: {
        '01L': [['D-to-C', 'C-to-G', 'G-to-M']],
        '01R': [['D-to-C', 'C-to-apron', ...charlieApron, ...alpha, 'A1']],
        '28L': [
          [
            'delta-north',
            'delta-to-north-fork',
            'north-fork-to-F',
            ...foxtrotEast,
            'F',
            'F-to-hold',
          ],
          [...toPerimeter, 'F-to-hold'],
        ],
        '28R': [
          [
            'delta-north',
            'delta-to-north-fork',
            'north-fork-to-F',
            ...foxtrotEast,
            'F',
            ...charlie,
          ],
          [...toPerimeter, ...charlie],
        ],
      },
    },
    'concourse-e': {
      pushback: 'E-pushback',
      departureLabels: northLabels,
      departures: northDepartures([]),
    },
    'concourse-f-long': {
      pushback: 'F-long-pushback',
      departureLabels: northLabels,
      departures: northDepartures(['F-long-to-short', northToE]),
    },
    'concourse-f-short': {
      pushback: 'F-short-pushback',
      departureLabels: northLabels,
      departures: northDepartures([northToE]),
    },
    'concourse-g': {
      pushback: 'G-pushback',
      departureLabels: northLabels,
      departures: northDepartures(['G-to-F-long', 'F-long-to-short', northToE]),
    },

    // United's international Practice flight keeps the perimeter route.
    'united-stand': {
      pushback: 'unitedPushback',
      departureLabels: {
        '01R': ['A A1'],
        '28L': ['A via L'],
        '28R': ['A L C'],
      },
      departures: {
        '01R': [['unitedApron', ...alpha, 'A1']],
        '28L': [['unitedApron', ...perimeter, 'F', 'F-to-hold']],
        '28R': [['unitedApron', ...perimeter, 'F', ...charlie]],
      },
    },
    'jetblue-stand': concourseC,
    'concourse-c': concourseC,
  },
};
