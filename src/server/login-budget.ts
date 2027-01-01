import type { CloudflareEnv } from './env.ts';

const minute = 60_000;
const encoder = new TextEncoder();

type Budget = {
  global: number;
  sources: Record<string, number>;
};

interface Storage {
  kv: {
    get(key: string): Budget | undefined;
    put(key: string, value: Budget): void;
  };
}

// A bucket stores the time it will be full again. Each admission adds one
// refill interval. A rejection never pushes the next available slot back.
function reserve(
  fullAt: number,
  now: number,
  capacity: number,
  interval: number,
) {
  const next = Math.max(fullAt, now) + interval;
  return { next, wait: next - now - capacity * interval };
}

export class LoginBudget {
  #kv: Storage['kv'];

  constructor(state: { storage: Storage }) {
    this.#kv = state.storage.kv;
  }

  async fetch(request: Request) {
    const source = await request.text();
    if (!/^[a-f0-9]{64}$/.test(source))
      return new Response(null, { status: 400 });

    // Keep the check and both reservations synchronous in one SQLite object.
    const now = Date.now();
    const state = this.#kv.get('budget') ?? { global: 0, sources: {} };
    const local = reserve(state.sources[source] ?? 0, now, 5, 5 * minute);
    const global = reserve(state.global, now, 20, minute);
    const wait = Math.max(local.wait, global.wait);
    if (wait > 0)
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(wait / 1000)) },
      });

    // The global budget bounds how many sources can be active at once.
    for (const [key, until] of Object.entries(state.sources)) {
      if (until <= now) delete state.sources[key];
    }
    state.sources[source] = local.next;
    this.#kv.put('budget', { global: global.next, sources: state.sources });
    return new Response(null, { status: 204 });
  }
}

export async function loginRetryAfter(
  budget: CloudflareEnv['LOGIN_BUDGET'],
  ip: string,
  secret: string,
) {
  if (!budget) throw new Error('Missing login budget');
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const tag = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode('login-source:' + ip),
  );
  const body = Array.from(new Uint8Array(tag), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const response = await budget
    .getByName('short-final-login')
    .fetch(
      new Request('https://login-budget.internal/', { method: 'POST', body }),
    );
  if (response.status === 204) return 0;
  const seconds = Number(response.headers.get('Retry-After'));
  if (response.status === 429 && Number.isSafeInteger(seconds) && seconds > 0)
    return seconds;
  throw new Error('Invalid login budget response');
}
