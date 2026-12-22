import type { Appearance } from '../../../aircraft/catalog.ts';
import type { Point } from '../../../simulation/types.ts';

export interface ParkingPosition {
  center: Point;
  heading: number;
  appearance: Appearance;
  type: string;
}

// Presentation stands are separate from the stands used by the traffic scenario.
export const parking: readonly ParkingPosition[] = [
  {
    center: [-873, 344],
    heading: 2.04,
    appearance: { equipment: 'b738-scimitar', livery: 'asa-b738' },
    type: 'B738',
  },
  {
    center: [-807, 372],
    heading: 2.1,
    appearance: { equipment: 'b38m', livery: 'swa-b38m' },
    type: 'B38M',
  },
  {
    center: [-846, 258],
    heading: -1.87,
    appearance: { equipment: 'a321', livery: 'aal-a321' },
    type: 'A321',
  },
  {
    center: [-754, 232],
    heading: -2.09,
    appearance: { equipment: 'b739-scimitar', livery: 'asa-b739' },
    type: 'B739',
  },
  {
    center: [-771, -7],
    heading: 1.85,
    appearance: { equipment: 'e75l', livery: 'dal-e75l' },
    type: 'E75L',
  },
  {
    center: [-959, 45],
    heading: -2.66,
    appearance: { equipment: 'b738-scimitar', livery: 'ual-b738' },
    type: 'B738',
  },
  {
    center: [-1086, -36],
    heading: 1.95,
    appearance: { equipment: 'united-b787' },
    type: 'B789',
  },
  {
    center: [-1160, -54],
    heading: 1.62,
    appearance: { equipment: 'b772-ge90', livery: 'ual-b772' },
    type: 'B772',
  },
  {
    center: [-1142, 748],
    heading: -0.05,
    appearance: { equipment: 'jetblue-a320' },
    type: 'A320',
  },
  {
    center: [-1365, 645],
    heading: -2.62,
    appearance: { equipment: 'b772-ge90', livery: 'baw-b772' },
    type: 'B77W',
  },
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
