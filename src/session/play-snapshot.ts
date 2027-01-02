export const playSessionBucket = 'shortfinal-play-sessions';
export const playSessionPrefix = 'sessions/';
export const maxSnapshotBytes = 8 * 1024 * 1024;

export function playSessionKey(id: string) {
  return playSessionPrefix + id + '.txt';
}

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
