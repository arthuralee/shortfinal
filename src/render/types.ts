import type { Point } from '../simulation/types.ts';

export type WorldPoint = [x: number, y: number, z: number];

export interface TerminalFootprint {
  name: string;
  height: number;
  footprint: Point[];
  holes?: Point[][];
  sourceId?: number;
  boarding?: boolean;
}
