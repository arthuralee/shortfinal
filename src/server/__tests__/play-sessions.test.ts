import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import worker, { PlaySessions } from '../cloudflare.ts';
import type { CloudflareEnv } from '../env.ts';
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

async function fixture(t: TestContext) {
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
    async getAlarm() {
      return alarm;
    },
    async setAlarm(time: number) {
      alarm = time;
    },
  };
  const store = new PlaySessions({ storage });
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
    PLAY_SESSIONS: { getByName: () => store },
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
  return {
    db,
    env,
    send,
    login,
    alarm: () => alarm,
    expire: async () => {
      alarm = null;
      await store.alarm();
    },
  };
}

test('automatic logs preserve actual rejected and accepted radio turns and late uploads cannot undo closure', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { db, send, login } = await fixture(t);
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
  const rows = db.prepare('SELECT * FROM sessions').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].log, full());
  assert.ok(end.log.includes(wrong));
  assert.match(end.log, /cleared to land, Singapore/i);
  assert.doesNotMatch(end.log, /private-actor|test-password|guest:/);
  assert.equal(rows[0].status, 'ended');
  assert.equal(rows[0].commands, 1);
  assert.notEqual(rows[0].id, start.id);
  assert.equal((await send(start, { Cookie: await login() })).status, 204);
  assert.equal(db.prepare('SELECT id FROM sessions').all().length, 2);
});

test('session archive is write-only, signed-in, same-origin, rate-limited and bounded', async (t) => {
  const { env, send, db } = await fixture(t);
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
  assert.equal(db.prepare('SELECT id FROM sessions').all().length, 0);
});

test('the archive expires without further traffic and retains only the newest 500 shifts', async (t) => {
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const { send, db, alarm, expire } = await fixture(t);
  const host = createShiftHost(session('sfoPacific'), 'ground');
  const log = shiftLog(host, [], createRadioStats().export()).text;
  const snapshot = {
    airport: host.view.airport,
    scenario: host.view.mode,
    position: 'ground',
    log,
    status: 'active',
    sequence: 1,
    seconds: 0,
    movements: 0,
    commands: 0,
    conflicts: 0,
  };
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<500)
    INSERT INTO sessions SELECT i, ${now}, ${now}, 1, 'active','test','test','ground',0,0,0,0,'' FROM n`);
  assert.equal(
    (await send({ ...snapshot, id: crypto.randomUUID() })).status,
    204,
  );
  assert.equal(db.prepare('SELECT id FROM sessions').all().length, 500);
  assert.equal(
    db.prepare("SELECT id FROM sessions WHERE id='1'").get(),
    undefined,
  );
  const life = 14 * 86_400_000;
  assert.equal(alarm(), now + life);
  t.mock.timers.tick(1000);
  await send({ ...snapshot, id: crypto.randomUUID() });
  t.mock.timers.tick(life - 1000);
  await expire();
  assert.equal(db.prepare('SELECT id FROM sessions').all().length, 1);
  assert.equal(alarm(), now + life + 1000);
  t.mock.timers.tick(1000);
  await expire();
  assert.equal(alarm(), null);
  assert.equal(db.prepare('SELECT id FROM sessions').all().length, 0);
});
