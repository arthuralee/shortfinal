import content from '#content/plans';
import type { Airport } from '../airports/types.ts';
import type { Point } from '../simulation/types.ts';

export interface WorldBounds {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
}

export interface MapTile extends WorldBounds {
  url: string;
  label: string;
  layer: 'aerial' | 'detail' | 'roofs';
  width?: number;
  height?: number;
  mask?: Point[][];
}

export interface AirportPlanArt {
  airport: Airport;
  tiles: MapTile[];
  pavement: number[][][][];
  taxiLabels: [string, number, number][];
}

export const airportArt = new Map(
  content.map((entry) => [entry.airport.code, entry]),
);
