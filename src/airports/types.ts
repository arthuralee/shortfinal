import type { Point } from '../simulation/types.ts';

export interface TaxiExit {
  resource?: string;
  exit: Point[];
  crossings?: { runway: string; points: Point[] }[];
  ground: Point[];
}

export interface TaxiEntry {
  queue: Point[];
  feed: Point[];
  line: Point[];
}

export interface TaxiRoutes {
  entry: TaxiEntry & { name?: string };
  alternateEntries?: Record<string, TaxiEntry>;
  exits?: Record<string, TaxiExit>;
}

export interface RunwayLayout {
  threshold: number;
  entry: number;
  exit: number;
  lateExit: number;
  clear: number;
}

export interface GroundNetwork {
  // Segments include both endpoints and use the airport's world coordinates.
  segments: Record<string, Point[]>;
  // Directed exits per incoming segment. Coincident pavement does not imply a turn.
  turns: Record<string, string[]>;
  // Ordered taxiway designators per segment. Empty lists mark ramp connectors.
  taxiways?: Record<string, string[]>;
  // Additional taxiways on the runway queue beyond its entry segment.
  queueExtensions?: Record<string, string[]>;
  // Final queue turns that can be left implicit in a unique spoken route.
  queueTaxiways?: Record<string, string>;
  // Runway → queue join segment → named entry. Unlisted joins feed the default.
  departureEntries?: Record<string, Record<string, string>>;
  crossings?: Record<string, string>;
  // Runway → exit → permitted first segments, after all runway crossings.
  arrivals?: Record<string, Record<string, string[]>>;
  staging?: Record<string, { start: string; entries: string[] }>;
  stands: Record<
    string,
    {
      pushback: string;
      // Ramp owns the last segment, ending at the start of pushback.
      parking?: string;
      // Runway → segments authorized to join its queue from this stand.
      departures: Record<string, string[]>;
    }
  >;
}

export interface Airport {
  location?: { latitude: number; longitude: number; timeZone: string };
  code: string;
  name: string;
  city: string;
  frequency: string;
  menuImage?: string;
  departure: string;
  departureAliases?: string[];
  departureFrequency?: string;
  groundFrequency?: string;
  departureHandoff?: 'contact' | 'monitor';
  arrivalTaxiTarget?: 'the ramp' | 'parking';
  ground?: GroundNetwork;
  pavements: Record<string, { start: Point; end: Point; width?: number }>;
  directions: Record<
    string,
    {
      pavement: string;
      visualApproach?: string;
      reverse?: boolean;
      side?: 1 | -1;
      exitSide?: 1 | -1;
      layout?: Partial<RunwayLayout>;
      taxiIn?: boolean;
      cross?: string;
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
  layout: RunwayLayout;
  view: {
    x: number;
    z: number;
    height: number;
    pan: number;
    mobilePan: number;
    zoom: number;
  };
}
