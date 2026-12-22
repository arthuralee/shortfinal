import type { Point } from '../../../simulation/types.ts';

export interface ParkingPosition {
  center: Point;
  heading: number;
  paint: string;
  type: string;
}

// Presentation stands are separate from the stands used by the traffic scenario.
export const parking: readonly ParkingPosition[] = [
  { center: [-873, 344], heading: 2.04, paint: 'ALASKA', type: 'B738' },
  { center: [-807, 372], heading: 2.1, paint: 'SOUTHWEST', type: 'B38M' },
  { center: [-846, 258], heading: -1.87, paint: 'AMERICAN', type: 'A321' },
  { center: [-754, 232], heading: -2.09, paint: 'ALASKA', type: 'B739' },
  { center: [-771, -7], heading: 1.85, paint: 'DELTA', type: 'E75L' },
  { center: [-959, 45], heading: -2.66, paint: 'UNITED', type: 'B738' },
  { center: [-1086, -36], heading: 1.95, paint: 'UNITED', type: 'B789' },
  { center: [-1160, -54], heading: 1.62, paint: 'UNITED', type: 'B772' },
  { center: [-1142, 748], heading: -0.05, paint: 'JETBLUE', type: 'A320' },
  { center: [-1365, 645], heading: -2.62, paint: 'SPEEDBIRD', type: 'B77W' },
];

interface ServiceRoute {
  waypoints: Point[];
  vehicle: 'baggage tug' | 'catering truck';
  speed: number;
  phase: number;
}

export const serviceRoutes: readonly ServiceRoute[] = [
  {
    waypoints: [
      [-852, 302],
      [-821, 298],
      [-777, 283],
      [-758, 297],
      [-775, 312],
      [-824, 315],
    ],
    vehicle: 'baggage tug',
    speed: 3.4,
    phase: 0,
  },
  {
    waypoints: [
      [-743, 320],
      [-724, 310],
      [-712, 282],
      [-717, 266],
      [-732, 278],
      [-741, 304],
    ],
    vehicle: 'catering truck',
    speed: 2.7,
    phase: 12,
  },
];
