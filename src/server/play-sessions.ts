import {
  maxSnapshotBytes,
  playSessionKey,
  type PlaySnapshot,
} from '../session/play-snapshot.ts';
import type { CloudflareEnv, PlaySessionBucket } from './env.ts';
import { readLimited } from './radio-input.ts';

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
    await storeCheckpoint(env.PLAY_SESSIONS, data);
    return reply(204);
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

// R2 permits one write per second to a key. Pause and End often race.
// Retry from the current metadata after a collision or transient storage error.
export async function storeCheckpoint(
  bucket: PlaySessionBucket,
  { id, log, ...fields }: PlaySnapshot,
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 1100)),
) {
  const key = playSessionKey(id);
  const metadata = Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, String(value)]),
  );
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await wait();
    try {
      const current = await bucket.head(key);
      const previous = current?.customMetadata;
      if (
        previous &&
        (Number(previous.sequence) >= fields.sequence ||
          !['active', 'paused'].includes(previous.status))
      )
        return;
      const result = await bucket.put(key, log, {
        onlyIf: current
          ? { etagMatches: current.etag }
          : { etagDoesNotMatch: '*' },
        httpMetadata: {
          contentType: 'text/plain; charset=utf-8',
          cacheControl: 'private, no-store',
        },
        customMetadata: {
          ...metadata,
          created: previous?.created ?? new Date().toISOString(),
        },
      });
      if (result) return;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  throw new Error('Concurrent play session update');
}
