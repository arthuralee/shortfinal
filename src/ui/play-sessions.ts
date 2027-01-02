import {
  maxSnapshotBytes,
  type PlaySnapshot,
} from '../session/play-snapshot.ts';
import type { ShiftHost } from '../session/shift-host.ts';
import { byId } from './dom.ts';

declare const __SHORT_FINAL_HOSTED__: boolean;

async function upload(body: Blob) {
  // Browsers share a 64 KiB keepalive allowance across in-flight requests.
  const response = await fetch('/api/play-sessions', {
    method: 'POST',
    body,
    keepalive: body.size <= 60_000,
    signal: AbortSignal.timeout(20_000),
  });
  return response.status;
}

export function recordPlaySession(
  host: ShiftHost,
  fullLog: () => string,
  send = upload,
) {
  const id = crypto.randomUUID();
  let sequence = 0;
  let finished = false;
  const timer = setInterval(() => {
    if (host.playing) void checkpoint();
  }, 120_000);

  async function checkpoint() {
    if (finished) return;
    const s = host.view;
    finished = s.finished;
    if (finished) clearInterval(timer);
    try {
      const data: PlaySnapshot = {
        id,
        sequence: ++sequence,
        status: s.separationFailure
          ? 'failed'
          : s.recording.ended
            ? 'ended'
            : finished
              ? 'completed'
              : host.paused
                ? 'paused'
                : 'active',
        airport: s.airport,
        scenario: s.mode,
        position: s.controlMode ?? 'tower',
        seconds: Math.floor(s.t),
        movements: s.moved,
        conflicts: s.conflicts,
        commands: host.playerCommands,
        log: fullLog(),
      };
      const body = new Blob([JSON.stringify(data)], {
        type: 'application/json',
      });
      if (body.size > maxSnapshotBytes) {
        clearInterval(timer);
        return;
      }
      const status = await send(body).catch(() => 503);
      if (finished && data.sequence === sequence && status >= 500) {
        setTimeout(() => void send(body).catch(() => {}), 3000);
      }
    } catch {
      // A failed export must never prevent play or the manual download.
    }
  }
  void checkpoint();
  return checkpoint;
}

export function bindPlaySessions(fullLog: () => string) {
  const hosted =
    typeof __SHORT_FINAL_HOSTED__ !== 'undefined' && __SHORT_FINAL_HOSTED__;
  const checkbox = byId<HTMLInputElement>('share-shift');
  byId('share-shift-notice').hidden = !hosted;
  let save: ReturnType<typeof recordPlaySession> | undefined;
  let current: ShiftHost | undefined;
  // The normal visibility-change pause already saves. Some navigations
  // deliver pagehide first, while the simulation is still running.
  if (hosted)
    window.addEventListener('pagehide', () => {
      if (current?.playing) void save?.();
    });
  return {
    start(host: ShiftHost) {
      current = host;
      save =
        hosted && checkbox.checked
          ? recordPlaySession(host, fullLog)
          : undefined;
    },
    checkpoint() {
      void save?.();
    },
    finish() {
      void save?.();
      save = undefined;
      current = undefined;
    },
  };
}
