import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker, { PlaySessions } from '../cloudflare.ts';
import { storeCheckpoint } from '../play-sessions.ts';
import type { CloudflareEnv, PlaySessionBucket } from '../env.ts';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import { createRadioStats } from '../../radio/scheduling/stats.ts';
import { shiftLog } from '../../ui/shift-log.ts';
import { recordPlaySession } from '../../ui/play-sessions.ts';
import {
  maxSnapshotBytes,
  type PlaySnapshot,
} from '../../session/play-snapshot.ts';

const origin = 'https://game.test';
const allow = { limit: async () => ({ success: true }) };

function archive() {
  const objects = new Map<
    string,
    { etag: string; log: string; customMetadata: Record<string, string> }
  >();
  let version = 0;
  const bucket: PlaySessionBucket = {
    async head(key) {
      return objects.get(key) ?? null;
    },
    async put(key, log, { onlyIf, customMetadata, httpMetadata }) {
      const current = objects.get(key);
      if ('etagMatches' in onlyIf) {
        if (current?.etag !== onlyIf.etagMatches) return null;
      } else {
        assert.equal(onlyIf.etagDoesNotMatch, '*');
        if (current) return null;
      }
      assert.equal(httpMetadata.contentType, 'text/plain; charset=utf-8');
      const row = { etag: String(++version), log, customMetadata };
      objects.set(key, row);
      return row;
    },
  };
  return { objects, bucket };
}

async function fixture() {
  const { bucket, objects } = archive();
  const env: CloudflareEnv = {
    SHORTFINAL_PASSWORD: 'test-password',
    SHORTFINAL_SESSION_SECRET: 'a-secret-only-used-in-local-tests',
    ASSETS: { fetch: () => new Response('asset') },
    LOGIN_RATE_LIMIT: allow,
    LOGIN_BUDGET: {
      getByName: () => ({
        fetch: async () => new Response(null, { status: 204 }),
      }),
    },
    PLAY_SESSION_LIMIT: allow,
    PLAY_SESSIONS: bucket,
  };
  async function login() {
    const response = await worker.fetch(
      new Request(origin + '/sign-in', {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({ password: 'test-password' }),
      }),
      env,
    );
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const cookie = await login();
  const send = (
    value: unknown,
    headers: Record<string, string> = {},
    method = 'POST',
  ) =>
    worker.fetch(
      new Request(origin + '/api/play-sessions', {
        method,
        headers: {
          Cookie: cookie,
          Origin: origin,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: method === 'POST' ? JSON.stringify(value) : undefined,
      }),
      env,
    );
  return { objects, env, send, login };
}

test('automatic logs preserve actual rejected and accepted radio turns and late uploads cannot undo closure', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { objects, send, login } = await fixture();
  const host = createShiftHost(session('sfoPacific'), 'combined');
  const seat = host.connect('tower', 'private-actor');
  host.start();
  const full = () =>
    shiftLog(host, host.view.events, createRadioStats().export()).text;
  const uploads: Blob[] = [];
  const save = recordPlaySession(host, full, async (body) => {
    uploads.push(body);
    return 204;
  });
  const wrong = 'Singapore 33, runway 28R cleared to land.';
  assert.ok(seat.send({ transcript: wrong }).error);
  host.advance(1);
  assert.ok(
    seat.send({ transcript: 'Singapore thirty two runway 28R cleared to land' })
      .text,
  );
  t.mock.timers.tick(120_000);
  host.pause(true);
  await save();
  t.mock.timers.tick(120_000);
  host.endSession();
  await save();
  t.mock.timers.tick(120_000);
  const snapshots: PlaySnapshot[] = await Promise.all(
    uploads.map(async (b) => JSON.parse(await b.text())),
  );
  assert.deepEqual(
    snapshots.map((s) => s.status),
    ['active', 'active', 'paused', 'ended'],
  );
  const [start, active, paused, end] = snapshots;
  for (const data of [
    start,
    paused,
    active,
    end,
    active,
    end,
    { ...start, sequence: 99 },
  ])
    assert.equal((await send(data)).status, 204);
  const rows = Array.from(objects.values());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].log, full());
  assert.ok(end.log.includes(wrong));
  assert.match(end.log, /cleared to land, Singapore/i);
  assert.doesNotMatch(end.log, /private-actor|test-password|guest:/);
  assert.equal(rows[0].customMetadata.status, 'ended');
  assert.equal(rows[0].customMetadata.commands, '1');
  assert.equal(rows[0].customMetadata.sequence, '4');
  assert.doesNotMatch(
    JSON.stringify(rows[0].customMetadata),
    /guest:|Singapore|private-actor|log|password/i,
  );
  assert.match([...objects.keys()][0], /^sessions\/[a-f0-9]{32}\.txt$/);
  assert.equal((await send(start, { Cookie: await login() })).status, 204);
  assert.equal(objects.size, 2);
});

test('session archive is write-only, signed-in, same-origin, rate-limited and bounded', async () => {
  const { env, send, objects } = await fixture();
  assert.equal((await send({}, { Cookie: '' })).status, 401);
  assert.equal((await send({}, {}, 'GET')).status, 405);
  assert.equal((await send({}, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await send({}, { 'Content-Type': 'audio/webm' })).status, 415);
  assert.equal(
    (await send({ id: crypto.randomUUID(), log: 'invalid' })).status,
    400,
  );
  assert.equal((await send('x'.repeat(maxSnapshotBytes))).status, 400);
  env.PLAY_SESSION_LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await send({})).status, 429);
  env.PLAY_SESSIONS = undefined;
  assert.equal((await send({})).status, 503);
  assert.equal(objects.size, 0);
});

test('the original SQL archive continues to expire even without new writes', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let alarm: number | null = null;
  const storage = {
    sql: {
      exec<T>(query: string, ...args: (number | string)[]) {
        if (query.includes('CREATE TABLE')) db.exec(query);
        else {
          const [row] = db.prepare(query).all(...args);
          return { one: () => row as T };
        }
        return {
          one(): T {
            throw Error('No DDL result');
          },
        };
      },
    },
    async setAlarm(time: number) {
      alarm = time;
    },
  };
  const store = new PlaySessions({ storage });
  db.exec(
    `CREATE TABLE sessions(updated INTEGER);INSERT INTO sessions VALUES (${now}),(${now + 1000})`,
  );
  t.mock.timers.tick(14 * 86400000);
  await store.alarm();
  assert.equal(db.prepare('SELECT * FROM sessions').all().length, 1);
  assert.equal(alarm, Date.now() + 1000);
  t.mock.timers.tick(1000);
  await store.alarm();
  assert.equal(db.prepare('SELECT * FROM sessions').all().length, 0);
});

function checkpoint(
  sequence: number,
  status: PlaySnapshot['status'],
): PlaySnapshot {
  return {
    id: '1'.repeat(32),
    airport: 'TEST',
    scenario: 'trial',
    position: 'ground',
    status,
    sequence,
    commands: sequence,
    seconds: sequence,
    movements: 0,
    conflicts: 0,
    log: 'log ' + sequence,
  };
}
test('R2 rechecks metadata after concurrent creates and conflicting final updates', async () => {
  const { bucket, objects } = archive();
  let retries = 0;
  const wait = async () => {
    retries++;
  };
  const save = (seq: number, status: PlaySnapshot['status']) =>
    storeCheckpoint(bucket, checkpoint(seq, status), wait);
  await Promise.all([save(1, 'active'), save(2, 'active')]);
  const before = Array.from(objects.values())[0];
  assert.equal(before.log, 'log 2');
  await Promise.all([save(3, 'paused'), save(4, 'completed')]);
  assert.equal(retries, 2);
  await save(5, 'active');
  assert.equal(objects.size, 1);
  const after = Array.from(objects.values())[0];
  assert.equal(after.log, 'log 4');
  assert.equal(after.customMetadata.created, before.customMetadata.created);
});
test('a burst of saves retries a throttled final checkpoint and stops after persistent errors', async () => {
  const { bucket, objects } = archive();
  const put = bucket.put;
  let failures = 1;
  bucket.put = async (...args) => {
    if (failures-- > 0) throw Error('TooManyRequests');
    return put(...args);
  };
  let retries = 0;
  const wait = async () => {
    retries++;
  };
  await storeCheckpoint(bucket, checkpoint(1, 'paused'), wait);
  failures = 1;
  await storeCheckpoint(bucket, checkpoint(2, 'failed'), wait);
  assert.equal(retries, 2);
  assert.equal(Array.from(objects.values())[0].customMetadata.status, 'failed');
  objects.clear();
  failures = 10;
  await assert.rejects(
    storeCheckpoint(bucket, checkpoint(1, 'active'), wait),
    /TooManyRequests/,
  );
  assert.equal(retries, 4);
});
