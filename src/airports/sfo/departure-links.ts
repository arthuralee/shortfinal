import type { GroundNetwork } from '../types.ts';
import { sfoArrivalSegments } from './arrival-routes.ts';
import { sfoSegments } from './ground-segments.ts';

export const sfoDepartureLinks: GroundNetwork['segments'] = {
  'alpha-to-B5': sfoArrivalSegments['B5-to-alpha'].toReversed(),
  'G-to-B5': sfoArrivalSegments['B5-to-G'].toReversed(),
  'B5-to-B4': sfoArrivalSegments['B4-to-B5'].toReversed(),
  'B4-to-B1': sfoArrivalSegments['B1-to-B4'].toReversed(),
  'F-long-to-B1': sfoArrivalSegments['B1-to-F-long'].toReversed(),
  'B1-to-B-K': sfoArrivalSegments['B-K-to-B1'].toReversed(),
  'B-K-to-28L-D': sfoArrivalSegments['B-after-28L-D'].toReversed(),
  'B-28L-D-to-28R-D': sfoArrivalSegments['B-after-28R-D'].toReversed(),
  'B-28R-D-to-28L-T': sfoArrivalSegments['B-after-28L-T'].toReversed(),
  'B-28L-T-to-28R-T': sfoArrivalSegments['B-after-28R-T'].toReversed(),
  'B-28R-T-to-28L-E': sfoArrivalSegments['B-after-28L-E'].toReversed(),
  'A-join-to-Y': sfoSegments.toSouthA.toReversed(),
  'Y-B-south-to-apron': sfoSegments['Y-to-B-south'].toReversed(),
  'Y-apron-to-B-north': sfoSegments['Y-to-apron'].toReversed(),
  'B-north-to-Y': sfoArrivalSegments['Y-to-B-north'].toReversed(),
  'Y-to-C': sfoSegments.jetBlueApron.toReversed(),
  'H-to-C-on-A': sfoSegments['A-C-to-H'].toReversed(),
  'B-south-to-H-on-A': [
    sfoSegments['B-south-pushback'].at(-1)!,
    [-1007, 929],
    [-993, 933],
    [-982, 929],
    [-976, 919],
    [-975, 906],
    [-976, 891],
    [-974, 870],
    sfoSegments['A-C-to-H'].at(-1)!,
  ],
  'A-C-to-G': [
    sfoSegments['A-C-to-H'][0],
    [-809, 587],
    [-788, 562],
    [-765, 543],
    [-746, 531],
    sfoSegments.gWest[0],
  ],
};
