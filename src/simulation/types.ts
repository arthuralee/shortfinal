export type ControlMode = 'tower' | 'ground' | 'combined';
export type Frequency = 'tower' | 'ground';
export type TransmitOn = Frequency | 'both';
export type Point = [x: number, z: number];
export type TrafficSeed = [id: string, runway: string, due: number];

export interface Motion {
  x: number;
  y: number;
  z: number;
  heading: number;
  spd: number;
  groundSpeed: number;
  route: Point[];
  perf: import('../aircraft/performance.ts').AircraftPerformance;
}

export type Phase =
  | 'gate'
  | 'pushing'
  | 'taxiIn'
  | 'holding'
  | 'turning'
  | 'lined'
  | 'rolling'
  | 'airborne'
  | 'final'
  | 'goaround'
  | 'exiting'
  | 'vacated'
  | 'crossing'
  | 'holdingCross'
  | 'taxi'
  | 'parked'
  | 'runwaystop'
  | 'departed';

// A historical gate label is independent of the modeled stand position.
export interface GateAssignment {
  gate?: string;
  match: 'flight-number' | 'carrier-time-inferred' | 'unmatched';
}

export interface FlightStrip {
  id: string;
  callsign?: string;
  operator?: string;
  flight?: string;
  appearance?: import('../aircraft/catalog.ts').Appearance;
  operation?: number;
  second?: number;
  phase?: Phase;
  arrival?: boolean;
  clear?: string | null;
  groundHandoff?: boolean;
  crossingRequest?: string;
  holdShortRunway?: string;
  nextCrossingRunway?: string;
  rwy?: string;
  from?: string;
  to?: string;
  type?: string;
  strip?: string;
  stripIdent?: string;
  due?: number;
  scheduledLocal?: string;
  scheduledOrder?: number;
  arrivalStand?: string;
  departureStand?: string;
  arrivalGate?: GateAssignment;
  departureGate?: GateAssignment;
}

export interface Aircraft
  extends
    FlightStrip,
    Pick<Motion, 'x' | 'y' | 'z' | 'heading' | 'spd' | 'groundSpeed'> {
  phase: Phase;
  type: string;
  rwy: string;
  due: number;
  callsign: string;
  color: string;
  motion: Motion;
  controller: 'ramp' | 'ground' | 'tower' | 'departure';
  manualGround?: boolean;
  groundRequest?: 'taxi' | 'crossing' | 'tower';
  taxiHeld?: boolean;
  taxiwayHold?: { remaining: number; offset: number; taxiway: string };
  monitorAt?: { remaining: number; taxiway: string };
  trafficSequence?: {
    action: 'giveWay' | 'follow';
    target: string;
    waitForPass?: {
      junction?: Point;
      route?: string;
      phase: Phase;
      since?: number;
      reportedAt?: number;
    };
  };
  // Accepted route that has not started, including a hold during its readback.
  pendingTaxi?: { runway?: string; destination?: string; holdRunway?: string };
  taxiRoute?: string;
  taxiObstruction?: { traffic: string; since: number };
  blockedTaxi?: {
    traffic: string;
    reportedAt: number;
    alternative?: string;
    via?: string;
  };
  groundLeg?: number;
  // Remaining waypoint counts at the end of the exit and at the Ramp boundary.
  arrivalTaxi?: Readonly<{ afterExit: number; parking: number }>;

  towerReturnAt?: number;
  coordinatedCrossing?: string;
  pushbackAt?: number;
  pushbackHeld?: boolean;
  airframe?: string;
  departureEntry?: string;
  taxiReadyAt?: number;
  readyAt?: number;
  willCallReady?: boolean;
  lineupAt?: number;
  thrustAt?: number;
  departureUrgency?: 'immediate' | 'minimumDelay';
  expediteCrossing?: boolean;
  expediteVacating?: boolean;
  keepApproachSpeed?: boolean;
  keepTaxiSpeed?: boolean;
  departureSlot?: number;
  departureHoldAt?: number;
  requestedExit?: string;
  exitName?: string;
  runwayExit?: number;
  checked?: boolean;
  trafficReported?: boolean;
  pilotWait?: {
    call:
      'readyAgain' | 'requestDeparture' | 'requestGround' | 'crossingReminder';
    at?: number;
  };
  crossedRunway?: string;
  arrivalCrossingIndex?: number;
  crossingRunway?: string;
  acknowledgedHold?: string;
  missedApproach?: boolean;
  returning?: boolean;
  surfacePlan?: SurfaceAction[];
}

export interface ShiftEvent {
  yieldAt?: string;
  trafficId?: string;
  exitRefusal?: ExitRefusal;
  repeated?: true;
  position?: import('../radio/phraseology/pilot-conversation.ts').PilotPosition;
  frequency?: Frequency;
  destination?: string;
  departureEntry?: string;
  kind: string;
  text: string;
  t?: number;
  id?: string;
  radio?: string;
  rwy?: string;
  holdRunway?: string;
  crossingRunways?: string[];
  actions?: SurfaceAction[];
  cause?: string;
  phrasing?: import('../radio/phraseology/variations.ts').Phrasing;
}

export interface Shift {
  evaluation: ReturnType<typeof import('./evaluation.ts').newEvaluation>;
  continuous?: {
    cursor: number;
    refresh: number;
    offset: number;
    correction: number;
  };
  controlMode?: ControlMode;
  pendingReadbacks?: {
    command: number;
    reply: ShiftEvent;
    heldTaxi?: Aircraft['pendingTaxi'];
  }[];
  recording: import('./replay/recording.ts').Recording;
  mode: string;
  airport: string;
  rollingBoard?: boolean;
  t: number;
  planes: Record<string, Aircraft>;
  events: ShiftEvent[];
  lastPilotCallAt?: number;
  moved: number;
  score: number;
  conflicts: number;
  activeConflict: boolean;
  runwayConflicts?: string[];
  finished: boolean;
  shiftDuration: number;
  scheduleDate: string;
  clockStart: number;
  total: number;
  schedule: FlightStrip[];
  queue: TrafficSeed[];
  separationFailure?: { airplanes: string[]; distance: number };
}

export type SurfaceAction =
  | { action: 'exit'; exit: string; runway?: never; expedite?: true }
  | { action: 'cross'; runway: string; exit?: never; expedite?: true }
  | { action: 'hold'; runway: string; exit?: never; expedite?: never }
  | { action: 'handoffGround'; runway?: never; exit?: never; expedite?: never };

export type CommandPace =
  'immediate' | 'minimumDelay' | 'keepSpeedUp' | 'expedite';

export type CommandIntent =
  | {
      action: string;
      trafficId?: string;
      yieldAt?: string;
      holdRunway?: string;
      destination?: string;
      runway?: string;
      pace?: CommandPace;
    }
  | { actions: SurfaceAction[] };

export type CommandOption = CommandIntent & {
  via?: string;
  turn?: { direction: 'left' | 'right'; taxiway: string };
};

export interface ParsedClearance {
  yieldAt?: string;
  holdRunway?: string;
  clarification?: 'verifyRunway' | 'verifyTaxiRoute';
  trafficId?: string;
  pilotQuery?: import('../radio/phraseology/pilot-conversation.ts').PilotQuery;
  pace?: CommandPace;
  departureEntry?: string;
  id?: string;
  action?: string;
  actions?: SurfaceAction[];
  destination?: string;
  runway?: string;
  error?: string;
  dialogue?: boolean;
}

export interface ExitRefusal {
  exit: string;
  alternative?: string;
}

export interface CommandResult {
  pilotRefusal?: boolean;
  exitRefusal?: ExitRefusal;
  text?: string;
  error?: string;
}

export interface TaxiPreview {
  taxi: Point[];
  crossings: string[];
  entry?: string;
  isDefaultEntry?: boolean;
}
