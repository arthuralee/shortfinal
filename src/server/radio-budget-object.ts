import type { RadioEnv } from './env.ts';
import {
  radioDayMs,
  radioDenial,
  radioLeaseId,
  radioLeaseMs,
  radioLimits,
  radioPlayerHash,
} from './radio-budget.ts';

interface Storage {
  sql: {
    exec<T>(query: string, ...parameters: (number | string)[]): { one(): T };
  };
  transactionSync<T>(callback: () => T): T;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
}

export class RadioBudget {
  #storage: Storage;
  #env: RadioEnv;

  constructor(state: { storage: Storage }, env: RadioEnv) {
    this.#storage = state.storage;
    this.#env = env;
    this.#storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS daily_usage (
        player TEXT PRIMARY KEY,
        day INTEGER NOT NULL,
        calls INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS daily_day ON daily_usage(day);
      CREATE TABLE IF NOT EXISTS active_calls (
        id TEXT PRIMARY KEY,
        player TEXT NOT NULL,
        expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS active_expiry ON active_calls(expires);
      CREATE INDEX IF NOT EXISTS active_player ON active_calls(player);
    `);
  }

  #prune(now: number, day: number) {
    const { sql } = this.#storage;
    sql.exec('DELETE FROM active_calls WHERE expires <= ?', now);
    sql.exec('DELETE FROM daily_usage WHERE day < ?', day);
  }

  async alarm() {
    const now = Date.now();
    const day = Math.floor(now / radioDayMs);
    this.#prune(now, day);
    const { daily, expires } = this.#storage.sql
      .exec<{ daily: number; expires: number | null }>(
        `
        SELECT
          EXISTS(SELECT 1 FROM daily_usage) AS daily,
          (SELECT min(expires) FROM active_calls) AS expires
      `,
      )
      .one();
    const next = daily ? (day + 1) * radioDayMs : expires;
    if (next !== null) await this.#storage.setAlarm(next);
  }

  async fetch(request: Request) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const operation = new URL(request.url).pathname;
    const value = await request.text();
    const { sql } = this.#storage;

    if (operation === '/release' && radioLeaseId.test(value)) {
      sql.exec('DELETE FROM active_calls WHERE id = ?', value);
      return new Response(null, { status: 204 });
    }
    if (operation !== '/reserve' || !radioPlayerHash.test(value))
      return new Response(null, { status: 400 });

    const now = Date.now();
    const day = Math.floor(now / radioDayMs);
    const limits = radioLimits(this.#env);
    const result = this.#storage.transactionSync(() => {
      this.#prune(now, day);
      const usage = sql
        .exec<{ player: number; global: number; concurrent: number }>(
          `SELECT
            coalesce((SELECT calls FROM daily_usage WHERE player = ?), 0) AS player,
            coalesce((SELECT calls FROM daily_usage WHERE player = ''), 0) AS global,
            (SELECT count(*) FROM active_calls WHERE player = ?) AS concurrent`,
          value,
          value,
        )
        .one();
      const code = radioDenial(limits, usage);
      if (code) return { code };

      // The empty player key stores the global count. Both counts and the
      // lease must commit before the caller can contact the provider.
      sql.exec(
        `INSERT INTO daily_usage (player, day, calls) VALUES (?, ?, 1), ('', ?, 1)
          ON CONFLICT(player) DO UPDATE SET calls = daily_usage.calls + 1`,
        value,
        day,
        day,
      );
      const id = crypto.randomUUID();
      sql.exec(
        'INSERT INTO active_calls (id, player, expires) VALUES (?, ?, ?)',
        id,
        value,
        now + radioLeaseMs,
      );
      return { id };
    });

    if ('code' in result)
      return new Response(result.code, {
        status: result.code === 'radio_budget_unavailable' ? 503 : 429,
      });
    if ((await this.#storage.getAlarm()) === null)
      await this.#storage.setAlarm((day + 1) * radioDayMs);
    return new Response(result.id);
  }
}
