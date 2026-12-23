import type { GroundNetwork } from '../types.ts';
import { sfoArrivalSegments } from './arrival-routes.ts';
import { bravoB5 } from './ground-segments.ts';

const b1ToB5 = sfoArrivalSegments['B1-to-B5'];

export const sfoDepartureLinks: GroundNetwork['segments'] = {
  'B5-to-B1': b1ToB5.slice(0, b1ToB5.indexOf(bravoB5) + 1).reverse(),
  'F-long-to-B1': sfoArrivalSegments['B1-to-F-long'].toReversed(),
  'B1-to-B-K': sfoArrivalSegments['B-K-to-B1'].toReversed(),
  'B-K-to-28L-D': sfoArrivalSegments['B-after-28L-D'].toReversed(),
  'B-28L-D-to-28R-D': sfoArrivalSegments['B-after-28R-D'].toReversed(),
  'B-28R-D-to-28L-T': sfoArrivalSegments['B-after-28L-T'].toReversed(),
  'B-28L-T-to-28R-T': sfoArrivalSegments['B-after-28R-T'].toReversed(),
  'B-28R-T-to-28L-E': sfoArrivalSegments['B-after-28L-E'].toReversed(),
};
