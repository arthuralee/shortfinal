import type { Point } from '../game/types.ts';

export interface TaxiExit {
  exit: Point[];
  cross?: Point[];
  ground: Point[];
}

export interface TaxiRoutes {
  entry: { queue: Point[]; feed: Point[]; line: Point[] };
  exits?: Record<string, TaxiExit>;
}

export interface Airport {
  code: string;
  name: string;
  city: string;
  frequency: string;
  departure: string;
  departureAliases?: string[];
  groundFrequency?: string;
  pavements: Record<string, { start: Point; end: Point; width?: number }>;
  directions: Record<
    string,
    {
      pavement: string;
      reverse?: boolean;
      side?: 1 | -1;
      taxiIn?: boolean;
      cross?: string;
      axis: string;
      routes?: TaxiRoutes;
    }
  >;
  taxi: {
    hold: number;
    queue: number;
    entry: Point[];
    turnoff: Point[];
    apron: Point[];
  };
  layout: {
    threshold: number;
    entry: number;
    exit: number;
    lateExit: number;
    clear: number;
  };
  view: {
    x: number;
    z: number;
    height: number;
    pan: number;
    mobilePan: number;
    zoom: number;
  };
}
