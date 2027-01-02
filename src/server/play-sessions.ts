import {
  maxSnapshotBytes,
  type PlaySnapshot,
} from '../session/play-snapshot.ts';
import type { CloudflareEnv } from './env.ts';
import { readLimited } from './radio-input.ts';

const retentionMs = 14 * 86_400_000;
const namespace = 'short-final-playtests';

function reply(status: number) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function savePlaySession(
  request: Request,
  env: CloudflareEnv,
  user: string,
) {
  if (request.method !== 'POST') return reply(405);
  if (request.headers.get('Origin') !== new URL(request.url).origin)
    return reply(403);
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
    return reply(415);
  if (!env.PLAY_SESSIONS || !env.PLAY_SESSION_LIMIT) return reply(503);

  try {
    if (!(await env.PLAY_SESSION_LIMIT.limit({ key: user })).success)
      return reply(429);
    const text = await readLimited(request, maxSnapshotBytes).catch(() => null);
    if (!text) return reply(400);
    const data = parseSession(text);
    if (!data) return reply(400);
    // Scope writes to one signed-in session without storing a player identifier.
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(user + ':' + data.id),
    );
    data.id = Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const result = await env.PLAY_SESSIONS.getByName(namespace).fetch(
      new Request('https://play-sessions.internal/', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    );
    return reply(result.status === 204 ? 204 : 503);
  } catch {
    return reply(503);
  }
}

function parseSession(text: string): PlaySnapshot | undefined {
  let data: PlaySnapshot;
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (
    !data ||
    typeof data.id !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(data.id)
  )
    return;
  const {
    id,
    sequence,
    status,
    airport,
    scenario,
    position,
    seconds,
    movements,
    conflicts,
    commands,
    log,
  } = data;
  if (
    ![sequence, seconds, movements, conflicts, commands].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return;
  if (
    !['active', 'paused', 'ended', 'completed', 'failed'].includes(status) ||
    !['tower', 'ground', 'combined'].includes(position)
  )
    return;
  if (
    ![airport, scenario].every(
      (value) =>
        typeof value === 'string' && /^[a-zA-Z0-9@+_.-]{1,128}$/.test(value),
    )
  )
    return;
  if (
    typeof log !== 'string' ||
    !log.startsWith(`Short Final · ${airport} · ${position} · ${scenario}\n`) ||
    !log.includes('\nRadio diagnostics (JSON)\n') ||
    !log.includes('\nSimulation replay (JSON)\n')
  )
    return;
  return {
    id,
    sequence,
    status,
    airport,
    scenario,
    position,
    seconds,
    movements,
    conflicts,
    commands,
    log,
  };
}

interface Storage {
  sql: {
    exec<T>(query: string, ...values: (string | number)[]): { one(): T };
  };
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
}

export class PlaySessions {
  #storage: Storage;
  constructor(state: { storage: Storage }) {
    this.#storage = state.storage;
    state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, created INTEGER NOT NULL, updated INTEGER NOT NULL,
        sequence INTEGER NOT NULL, status TEXT NOT NULL, airport TEXT NOT NULL,
        scenario TEXT NOT NULL, position TEXT NOT NULL, seconds INTEGER NOT NULL,
        movements INTEGER NOT NULL, conflicts INTEGER NOT NULL, commands INTEGER NOT NULL,
        log TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sessions_updated ON sessions(updated);
    `);
  }

  async fetch(request: Request) {
    const s: PlaySnapshot = await request.json();
    const now = Date.now();
    const { sql } = this.#storage;
    // A late autosave must never replace the debrief or a newer checkpoint.
    sql.exec(
      `
      INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET updated=excluded.updated, sequence=excluded.sequence,
        status=excluded.status, seconds=excluded.seconds, movements=excluded.movements,
        conflicts=excluded.conflicts, commands=excluded.commands, log=excluded.log
      WHERE excluded.sequence > sessions.sequence AND sessions.status IN ('active','paused')
    `,
      s.id,
      now,
      now,
      s.sequence,
      s.status,
      s.airport,
      s.scenario,
      s.position,
      s.seconds,
      s.movements,
      s.conflicts,
      s.commands,
      s.log,
    );
    sql.exec(`DELETE FROM sessions WHERE rowid IN
      (SELECT rowid FROM sessions ORDER BY updated DESC, rowid DESC LIMIT -1 OFFSET 500)`);
    if ((await this.#storage.getAlarm()) === null)
      await this.#storage.setAlarm(now + retentionMs);
    return reply(204);
  }

  async alarm() {
    const { sql } = this.#storage;
    sql.exec(
      'DELETE FROM sessions WHERE updated <= ?',
      Date.now() - retentionMs,
    );
    const { oldest } = sql
      .exec<{ oldest: number | null }>(
        'SELECT min(updated) AS oldest FROM sessions',
      )
      .one();
    if (oldest !== null) await this.#storage.setAlarm(oldest + retentionMs);
  }
}
