// Keep the old object's scheduled expiry working until its last pre-R2
// checkpoint expires. There is no Worker binding or write path to this store.
const retentionMs = 14 * 86_400_000;
interface Storage {
  sql: {
    exec<T>(query: string, ...values: (string | number)[]): { one(): T };
  };
  setAlarm(at: number): Promise<void>;
}

export class PlaySessions {
  #storage: Storage;
  constructor(state: { storage: Storage }) {
    this.#storage = state.storage;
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
