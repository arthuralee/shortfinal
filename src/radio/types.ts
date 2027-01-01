export interface PilotSituation {
  readyForDeparture?: boolean;
  station?: 'ground';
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
  trafficId?: string;
  yieldAt?: string;
  exitRefusal?: import('../simulation/types.ts').ExitRefusal;
  repeated?: true;
  position?: import('./phraseology/pilot-conversation.ts').PilotPosition;
  scenario: string;
  id: string;
  station?: string;
  radio?: string;
  action?: string;
  actions?: import('../simulation/types.ts').SurfaceAction[];
  rwy?: string;
  destination?: string;
  departureEntry?: string;
  holdRunway?: string;
  crossingRunways?: string[];
  cause?: string;
  phrasing?: import('./phraseology/variations.ts').Phrasing;
  dialogue?: PilotDialogue;
}

export interface ReadbackTiming {
  totalMs: number;
  captureMs: number;
  transcribeMs: number;
  firstTextMs: number | null;
  postFinalMs: number;
}

export type RadioMode = 'full' | 'pilot' | 'text';

export interface TransmissionTiming {
  releasedAt: number;
  uploadAt: number;
  firstTextAt: number | null;
  finalAt: number;
}

export type TranscriptionUpdate =
  | { state: 'started' }
  | {
      state: 'failed' | 'final';
      reason?: string;
      partial: boolean;
      transport?: 'live' | 'upload';
      liveFallback?: string;
      timing?: TransmissionTiming;
    };

export type RadioPriority = 'urgent' | 'normal' | 'routine';
export type RadioTerminal =
  'unavailable' | 'interrupted' | 'expired' | 'dropped' | 'completed';

export interface RadioDeliveryOptions {
  clearance?: boolean;
  onInstruction?: (instruction: string, advisories?: string[]) => void;
  measure?: boolean;
  current?: () => boolean;
  onFrequency?: () => boolean;
  onRetry?: (attempt: number) => void;
  priority?: RadioPriority;
  onState?: (state: 'generating' | RadioTerminal, reason?: string) => void;
  onTiming?: (timing: ReadbackTiming) => void;
}

export type RadioMetric = (name: string, value?: number) => void;

export interface TowerRadioCallbacks {
  api?: string;
  onStatus(state: string, detail?: string): void;
  onTranscript(text: string): void;
  onTranscription?(update: TranscriptionUpdate): void;
  predictReadback?(text: string): RadioCue | null;
  onAvailability?(
    enabled: boolean,
    capable: boolean,
    reason?: 'missing_key' | 'status_unavailable',
  ): void;
  reception?(
    id: string,
  ): ReturnType<typeof import('./playback/reception.ts').reception> | undefined;
  onVoiceSource?(source: string, reason?: string): void;
  onMicState?(state: 'off' | 'arming' | 'armed'): void;
  onTiming?(timing: ReadbackTiming): void;
  onMetric?: RadioMetric;
}
