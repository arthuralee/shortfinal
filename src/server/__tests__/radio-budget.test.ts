import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { RadioEnv } from '../env.ts';
import { RadioBudget } from '../radio-budget-object.ts';
import { radioDayMs, radioLeaseMs, reserveRadio } from '../radio-budget.ts';

const player = (name: string) => name.repeat(64);
const levels = {
  RADIO_PLAYER_DAILY_LIMIT: '3',
  RADIO_GLOBAL_DAILY_LIMIT: '5',
  RADIO_PLAYER_CONCURRENCY: '2',
};

function fixture(t, config = levels) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let nextAlarm: number | null = null;
  const storage = {
    sql: {
      exec<T>(query: string, ...parameters: (number | string)[]) {
        if (query.trimStart().startsWith('CREATE TABLE')) {
          db.exec(query);
          return null;
        }
        const rows = db.prepare(query).all(...parameters);
        return {
          one() {
            assert.equal(rows.length, 1);
            return rows[0] as T;
          },
        };
      },
    },
    transactionSync<T>(callback: () => T) {
      db.exec('BEGIN');
      try {
        const result = callback();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async getAlarm() {
      return nextAlarm;
    },
    async setAlarm(time: number) {
      nextAlarm = time;
    },
  };
  let budget = new RadioBudget({ storage }, config);
  const releases: Promise<void>[] = [];
  const env: RadioEnv = {
    ...config,
    RADIO_BUDGET: { getByName: () => budget },
    radioBudgetRequired: true,
    waitForRadioRelease: (release) => releases.push(release),
  };
  return {
    db,
    env,
    releases,
    reopen() {
      budget = new RadioBudget({ storage }, config);
    },
    async runAlarm() {
      assert.equal(nextAlarm, Date.now());
      nextAlarm = null;
      await budget.alarm();
    },
  };
}

test('the coordinator counts paid calls atomically across players and releases leases once', async (t) => {
  const { env, releases, reopen } = fixture(t);
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () =>
      reserveRadio({ ...env }, player('a'), 'transcription'),
    ),
  );
  const allowed = attempts.filter((result) => 'release' in result);
  assert.equal(allowed.length, 2);
  assert.deepEqual(
    attempts.filter((result) => 'code' in result),
    Array.from({ length: 3 }, () => ({ code: 'radio_busy' })),
  );
  const firstRelease = allowed[0].release();
  assert.equal(allowed[0].release(), firstRelease);
  await firstRelease;
  assert.deepEqual(releases, [firstRelease]);

  assert.ok('release' in (await reserveRadio(env, player('a'), 'dialogue')));
  reopen();
  assert.deepEqual(await reserveRadio(env, player('a'), 'synthesis'), {
    code: 'radio_budget_exhausted',
  });
  assert.ok('release' in (await reserveRadio(env, player('b'), 'synthesis')));
  assert.ok(
    'release' in (await reserveRadio(env, player('c'), 'transcription')),
  );
  assert.deepEqual(await reserveRadio(env, player('d'), 'dialogue'), {
    code: 'radio_budget_exhausted',
  });
});

test('UTC rollover clears usage and preserves leases until release or expiry', async (t) => {
  const midnight = 2 * radioDayMs;
  let now = midnight - 1;
  t.mock.method(Date, 'now', () => now);
  const { db, env, runAlarm } = fixture(t, {
    RADIO_PLAYER_DAILY_LIMIT: '1',
    RADIO_GLOBAL_DAILY_LIMIT: '2',
    RADIO_PLAYER_CONCURRENCY: '1',
  });
  const first = await reserveRadio(env, player('a'), 'transcription');
  assert.ok('release' in first);
  assert.deepEqual(await reserveRadio(env, player('a'), 'synthesis'), {
    code: 'radio_budget_exhausted',
  });

  now = midnight;
  await runAlarm();
  assert.equal(db.prepare('SELECT 1 FROM daily_usage').get(), undefined);
  assert.deepEqual(await reserveRadio(env, player('a'), 'synthesis'), {
    code: 'radio_busy',
  });
  assert.ok('release' in (await reserveRadio(env, player('b'), 'dialogue')));

  now = midnight - 1 + radioLeaseMs;
  await runAlarm();
  assert.ok('release' in (await reserveRadio(env, player('a'), 'synthesis')));
  await first.release();
  assert.deepEqual(await reserveRadio(env, player('c'), 'dialogue'), {
    code: 'radio_budget_exhausted',
  });

  now = midnight + radioDayMs;
  await runAlarm();
  assert.equal(db.prepare('SELECT 1 FROM daily_usage').get(), undefined);
  assert.equal(db.prepare('SELECT 1 FROM active_calls').get(), undefined);
});

test('isolated runtime shares its local budget across requests and Cloudflare fails closed', async () => {
  const env = { RADIO_PLAYER_CONCURRENCY: '1' };
  const first = await reserveRadio({ ...env }, player('a'), 'transcription');
  assert.ok('release' in first);
  assert.deepEqual(await reserveRadio({ ...env }, player('a'), 'synthesis'), {
    code: 'radio_busy',
  });
  await first.release();
  assert.deepEqual(
    await reserveRadio(
      { RADIO_GLOBAL_DAILY_LIMIT: '1' },
      player('b'),
      'dialogue',
    ),
    { code: 'radio_budget_exhausted' },
  );
  assert.deepEqual(
    await reserveRadio(
      { RADIO_PLAYER_DAILY_LIMIT: '0' },
      player('b'),
      'dialogue',
    ),
    { code: 'radio_budget_exhausted' },
  );
  for (const unavailable of [
    { radioBudgetRequired: true },
    { RADIO_PLAYER_DAILY_LIMIT: '-1' },
    {
      RADIO_BUDGET: {
        getByName() {
          throw new Error('Coordinator unavailable');
        },
      },
    },
  ]) {
    assert.deepEqual(await reserveRadio(unavailable, player('b'), 'dialogue'), {
      code: 'radio_budget_unavailable',
    });
  }
});
