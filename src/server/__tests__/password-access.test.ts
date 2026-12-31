import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker from '../cloudflare.ts';
import type { CloudflareEnv } from '../env.ts';

const origin = 'https://shortfinal.test';
const password = 'fictional-shared-passphrase';
const env: CloudflareEnv = {
  SHORTFINAL_PASSWORD: password,
  SHORTFINAL_SESSION_SECRET: 'test-only-signing-secret-that-is-long-enough',
  LOGIN_RATE_LIMIT: { limit: async () => ({ success: true }) },
  ASSETS: {
    fetch: () =>
      new Response('game asset', { headers: { 'Cache-Control': 'public' } }),
  },
};

const request = (path: string, init?: RequestInit) =>
  new Request(origin + path, init);
const login = (candidate = password, from = origin) =>
  request('/sign-in', {
    method: 'POST',
    headers: { Origin: from, 'CF-Connecting-IP': '192.0.2.10' },
    body: new URLSearchParams({ password: candidate }),
  });

async function signIn() {
  const response = await worker.fetch(login(), env);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const cookie = response.headers.get('set-cookie');
  assert.match(
    cookie ?? '',
    /^__Host-shortfinal-session=[\w.-]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=28800$/,
  );
  return cookie!.split(';')[0]!;
}

test('the password gate protects pages, static assets, and both radio transports', async () => {
  const root = await worker.fetch(request('/'), env);
  assert.equal(root.status, 303);
  assert.equal(root.headers.get('location'), '/sign-in');
  const form = await worker.fetch(request('/sign-in'), env);
  assert.equal(form.status, 200);
  assert.equal(form.headers.get('cache-control'), 'no-store');
  assert.equal(form.headers.get('referrer-policy'), 'same-origin');
  assert.match(await form.text(), /type="password"/);
  for (const req of [
    request('/debug/'),
    request('/assets/game.js'),
    request('/models/equipment/example.glb'),
    request('/api/radio/status'),
    request('/api/radio/transcribe', { method: 'POST' }),
    request('/api/radio/live', {
      headers: { Origin: origin, Upgrade: 'websocket' },
    }),
  ]) {
    assert.equal((await worker.fetch(req, env)).status, 401);
  }

  const cookie = await signIn();
  const asset = await worker.fetch(
    request('/assets/game.js', { headers: { Cookie: cookie } }),
    env,
  );
  assert.equal(await asset.text(), 'game asset');
  assert.equal(asset.headers.get('cache-control'), 'private, no-cache');

  let upgrades = 0;
  const radio = {
    ...env,
    OPENAI_API_KEY: 'test-only-radio-key',
    async connectRealtime() {
      throw new Error('No provider connection expected');
    },
    acceptRealtime() {
      upgrades++;
      return new Response(null);
    },
  };
  const status = await worker.fetch(
    request('/api/radio/status', { headers: { Cookie: cookie } }),
    radio,
  );
  assert.equal((await status.json()).enabled, true);

  for (const from of [origin, 'https://elsewhere.test']) {
    const socket = await worker.fetch(
      request('/api/radio/live', {
        headers: { Cookie: cookie, Origin: from, Upgrade: 'websocket' },
      }),
      radio,
    );
    assert.equal(socket.status, from === origin ? 200 : 403);
  }
  assert.equal(upgrades, 1);
});

test('sign-in is origin checked, rate limited, and disabled without its required bindings', async () => {
  const keys: string[] = [];
  const limited = {
    ...env,
    LOGIN_RATE_LIMIT: {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        return { success: keys.length === 1 };
      },
    },
  };
  assert.equal(
    (await worker.fetch(login(password, 'https://elsewhere.test'), limited))
      .status,
    403,
  );
  const wrong = await worker.fetch(login('wrong password'), limited);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  const blocked = await worker.fetch(login(), limited);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.equal(blocked.headers.get('set-cookie'), null);
  assert.deepEqual(keys, ['192.0.2.10', '192.0.2.10']);
  assert.equal((await worker.fetch(login('x'.repeat(5000)), env)).status, 400);
  assert.equal(
    (
      await worker.fetch(login(), {
        ...env,
        SHORTFINAL_SESSION_SECRET: undefined,
      })
    ).status,
    503,
  );
  assert.equal(
    (
      await worker.fetch(request('/assets/game.js'), {
        ...env,
        LOGIN_RATE_LIMIT: undefined,
      })
    ).status,
    503,
  );
});

test('a short nonblank password supports sign-in and still requires the login limiter', async () => {
  const candidate = 'test-only';
  let attempts = 0;
  const config = {
    ...env,
    SHORTFINAL_PASSWORD: candidate,
    LOGIN_RATE_LIMIT: { limit: async () => ({ success: ++attempts <= 2 }) },
  };
  assert.equal((await worker.fetch(request('/sign-in'), config)).status, 200);
  assert.equal((await worker.fetch(login('incorrect'), config)).status, 401);
  const accepted = await worker.fetch(login(candidate), config);
  assert.equal(accepted.status, 303);
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal(
    (await worker.fetch(request('/', { headers: { Cookie: cookie } }), config))
      .status,
    200,
  );
  assert.equal((await worker.fetch(login(candidate), config)).status, 429);
});

test('sign-in diagnostics identify only invalid bindings and keep them out of the response', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const [overrides, names] of [
    [{ SHORTFINAL_PASSWORD: '   ' }, 'SHORTFINAL_PASSWORD'],
    [
      { SHORTFINAL_SESSION_SECRET: 'short-secret' },
      'SHORTFINAL_SESSION_SECRET',
    ],
    [{ LOGIN_RATE_LIMIT: undefined }, 'LOGIN_RATE_LIMIT'],
    [
      { SHORTFINAL_PASSWORD: undefined, SHORTFINAL_SESSION_SECRET: '' },
      'SHORTFINAL_PASSWORD,SHORTFINAL_SESSION_SECRET',
    ],
  ] as const) {
    const config = { ...env, ...overrides };
    const response = await worker.fetch(request('/sign-in'), config);
    assert.equal(response.status, 503);
    assert.doesNotMatch(
      await response.text(),
      /SHORTFINAL_|LOGIN_RATE_LIMIT|short-secret/,
    );
    assert.deepEqual(log.mock.calls.at(-1)?.arguments, [
      'sign_in_configuration_invalid',
      names,
    ]);
    await worker.fetch(request('/assets/game.js'), config);
  }
  assert.equal(log.mock.callCount(), 4);
});

test('missing or invalid passwords close every route even with an existing session', async () => {
  const cookie = await signIn();
  for (const password of [undefined, '', '  \t ', 'x'.repeat(257)]) {
    const config = { ...env, SHORTFINAL_PASSWORD: password };
    for (const path of [
      '/',
      '/sign-in',
      '/assets/game.js',
      '/api/radio/status',
      '/api/radio/live',
    ]) {
      const response = await worker.fetch(
        request(path, { headers: { Cookie: cookie } }),
        config,
      );
      assert.equal(response.status, 503, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('set-cookie'), null);
    }
  }
});

test('only a signed password session grants access to the Worker routes', async () => {
  const spoof = {
    'oai-authenticated-user-id': 'spoof',
    Cookie: '__Host-shortfinal-session=invalid',
  };
  for (const path of ['/assets/game.js', '/api/radio/status']) {
    assert.equal(
      (await worker.fetch(request(path, { headers: spoof }), env)).status,
      401,
    );
  }
  const headers = { Cookie: await signIn() };
  assert.equal(
    (await worker.fetch(request('/api/unknown', { headers }), env)).status,
    404,
  );
  assert.equal(
    (
      await worker.fetch(
        request('/assets/game.js', { headers, method: 'POST' }),
        env,
      )
    ).status,
    405,
  );
  const status = await worker.fetch(
    request('/api/radio/status', { headers }),
    env,
  );
  assert.equal((await status.json()).enabled, false);
});

test('sessions are host-bound, expire, and become invalid after password rotation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const cookie = await signIn();
  const status = () =>
    request('/api/radio/status', { headers: { Cookie: cookie } });
  assert.equal((await worker.fetch(status(), env)).status, 200);
  assert.equal(
    (
      await worker.fetch(status(), {
        ...env,
        SHORTFINAL_PASSWORD: 'new-fictional-passphrase',
      })
    ).status,
    401,
  );
  const otherHost = new Request('https://other.test/api/radio/status', {
    headers: { Cookie: cookie },
  });
  assert.equal((await worker.fetch(otherHost, env)).status, 401);
  t.mock.timers.tick(8 * 60 * 60 * 1000);
  assert.equal((await worker.fetch(status(), env)).status, 401);
});
