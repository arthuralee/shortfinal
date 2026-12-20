export type Point = [x: number, z: number];
export type TrafficSeed = [id: string, runway: string, due: number];

export interface Performance {
  brake: number;
  taxi: number;
  approach?: number;
  rotation?: number;
  takeoffAccel?: number;
  climb?: number;
  exitSpeed?: number;
  parking?: number;
}

export interface Motion {
  x: number;
  y: number;
  z: number;
  heading: number;
  spd: number;
  groundSpeed: number;
  route: Point[];
  perf: import('../aircraft/performance.ts').AircraftPerformance;
  alignRunway?: boolean;
  joinSpeed?: number;
  transferGroundSpeed?: boolean;
  stopMotion?: boolean;
  rejoin?: { t: number; x: number; y: number };
}

export interface FlightStrip {
  id: string;
  vehicle?: boolean;
  callsign?: string;
  flight?: string;
  appearance?: import('../aircraft/catalog.ts').Appearance;
  legacyModel?: string;
  operation?: number;
  second?: number;
  phase?: string;
  kind?: 'landing' | 'departure';
  arrival?: boolean;
  clear?: string | null;
  groundHandoff?: boolean;
  crossingRequest?: string;
  holdShortRunway?: string;
  nextCrossingRunway?: string;
  follow?: string | null;
  rwy?: string;
  from?: string;
  to?: string;
  type?: string;
  strip?: string;
  stripIdent?: string;
  due?: number;
  scheduledLocal?: string;
  scheduledOrder?: number;
  // Historical identity, independent of the simulation's modeled stand geometry.
  departureGate?: {
    gate?: string;
    match: 'flight-number' | 'carrier-time-inferred' | 'unmatched';
  };
}

export interface Aircraft
  extends
    FlightStrip,
    Pick<Motion, 'x' | 'y' | 'z' | 'heading' | 'spd' | 'groundSpeed'> {
  phase: string;
  color: string;
  route?: Point[];
  perf?: Performance;
  motion?: Motion;
  controller?: 'ground' | 'tower' | 'departure';
  groundLeg?: number;
  pushbackAt?: number;
  pushbackHeld?: boolean;
  airframe?: string;
  lineupBehind?: string | null;
  departureSlot?: number;
  requestedExit?: string;
  exitName?: string;
  afterVacate?: string;
  skipped?: string[] | boolean;
  runwayExit?: number;
  checked?: boolean;
  goal?: string;
  previous?: string;
  crossedRunway?: string;
  arrivalCrossingIndex?: number;
  crossingRunway?: string;
  acknowledgedHold?: string;
  missedApproach?: boolean;
  surfacePlan?: SurfaceAction[];
  surfacePlanAcknowledged?: boolean;
}

export interface ShiftEvent {
  kind: string;
  text: string;
  t?: number;
  id?: string;
  radio?: string;
  rwy?: string;
  holdRunway?: string;
  cause?: string;
}

export interface Shift {
  recording?: import('./replay/recording.ts').Recording;
  mode: string;
  airport?: string;
  rollingBoard?: boolean;
  t: number;
  planes: Record<string, Aircraft>;
  events: ShiftEvent[];
  moved: number;
  score: number;
  conflicts: number;
  activeConflict: boolean;
  runwayConflicts?: string[];
  finished: boolean;
  seed?: {
    arrival: Partial<Performance>;
    nextAt: number;
    vehicle?: boolean;
    second?: boolean;
  };
  spawned?: boolean;
  shiftDuration?: number;
  scheduleDate?: string;
  clockStart?: number;
  total?: number;
  schedule?: FlightStrip[];
  queue?: TrafficSeed[];
  separationFailure?: { airplanes: string[]; distance: number };
}

export type SurfaceAction =
  | { action: 'exit'; exit: string; runway?: never }
  | { action: 'cross' | 'hold'; runway: string; exit?: never }
  | { action: 'handoffGround'; runway?: never; exit?: never };

export type CommandIntent =
  | { action: string; destination?: string; runway?: string }
  | { actions: SurfaceAction[] };

export interface ParsedClearance {
  id?: string;
  action?: string;
  actions?: SurfaceAction[];
  destination?: string;
  runway?: string;
  then?: string;
  error?: string;
  dialogue?: boolean;
}

export interface ExitRefusal {
  exit: string;
  alternative?: string;
}

export interface CommandResult {
  exitRefusal?: ExitRefusal;
  text?: string;
  error?: string;
}
