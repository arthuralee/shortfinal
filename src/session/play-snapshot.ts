export const maxSnapshotBytes = 1_500_000;

export interface PlaySnapshot {
  id: string;
  sequence: number;
  status: 'active' | 'paused' | 'ended' | 'failed' | 'completed';
  airport: string;
  scenario: string;
  position: string;
  seconds: number;
  movements: number;
  conflicts: number;
  commands: number;
  log: string;
}
