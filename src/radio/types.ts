export interface RadioCue {
  scenario?: string;
  id: string;
  station?: string;
  radio?: string;
  action?: string;
  rwy?: string;
  holdRunway?: string;
  cause?: string;
  lead?: string;
  taxiTo?: string;
}

export interface ReadbackTiming {
  totalMs: number;
  captureMs: number;
  transcribeMs: number;
  firstTextMs: number | null;
  postFinalMs: number;
}
