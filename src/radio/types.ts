export interface PilotSituation {
  phase: string;
  clearance: string | null;
  altitudeAgl: number;
  speedKnots: number;
  onRunway: string | null;
  holdingShort: string | null;
  nextExit: string | null;
  exitTaxiway: string | null;
  destination: string | null;
  distanceFinalNm: number | null;
}

export interface PilotDialogue {
  transmission: string;
  situation: PilotSituation;
  textOnly?: boolean;
}

export interface RadioCue {
  scenario?: string;
  id: string;
  station?: string;
  radio?: string;
  action?: string;
  actions?: import('../game/types.ts').SurfaceAction[];
  rwy?: string;
  holdRunway?: string;
  cause?: string;
  lead?: string;
  taxiTo?: string;
  dialogue?: PilotDialogue;
}

export interface ReadbackTiming {
  totalMs: number;
  captureMs: number;
  transcribeMs: number;
  firstTextMs: number | null;
  postFinalMs: number;
}
