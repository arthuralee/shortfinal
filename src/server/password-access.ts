import { jwtVerify, SignJWT } from 'jose';
import type { CloudflareEnv } from './env.ts';
import { loginRetryAfter } from './login-budget.ts';
import { readLimited } from './radio-input.ts';

const signInPath = '/sign-in';
const cookieName = '__Host-shortfinal-session';
const sessionType = 'shortfinal-session+jwt';
const sessionAudience = 'shortfinal';
const sessionSeconds = 8 * 60 * 60;
const noStore = 'no-store';
const encoder = new TextEncoder();

function signInPage(status = 200, message = '', retry = 0) {
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Short Final</title>
<style>
  :root { color-scheme: dark; font: 16px/1.5 system-ui, sans-serif; background: #0b151c; color: #f3eee1 }
  body { min-height: 100dvh; display: grid; place-items: center; margin: 0 }
  main { box-sizing: border-box; width: min(100% - 32px, 464px); padding: clamp(20px, 6vw, 44px) }
  h1 { margin: 0; color: #fff3dc; font-size: clamp(42px, 11vw, 68px); font-weight: 900;
       font-style: italic; letter-spacing: -.06em; line-height: 1; text-transform: uppercase }
  p { margin: 18px 0; color: #d1d7db }
  form { display: grid; gap: 8px }
  label { font-weight: 680 }
  input, button { box-sizing: border-box; width: 100%; min-height: 48px; border: 1px solid #768590;
                  border-radius: 5px; padding: 10px 12px; font: inherit }
  input { background: #182730; color: #f3eee1 }
  button { margin-top: 8px; border-color: #ffd69d; background: #f0bd79; color: #251a11;
           font-weight: 800; cursor: pointer }
  button:hover { background: #ffd89e }
  :focus-visible { outline: 2px solid #ffdc9d; outline-offset: 3px }
  [role=alert] { color: #ffc7a6 }
</style>
</head>
<body>
<main>
  <h1>Short Final</h1>
  <p>Enter the shared password to start a shift.</p>
  ${message ? `<p role="alert">${message}</p>` : ''}
  <form action="${signInPath}" method="post">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="256">
    <button type="submit">Enter Short Final</button>
  </form>
</main>
</body>
</html>`,
    {
      status,
      headers: {
        'Cache-Control': noStore,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        ...(retry ? { 'Retry-After': String(retry) } : {}),
      },
    },
  );
}

async function matchesPassword(provided: string, expected: string) {
  const key = await crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(expected),
  );
  return crypto.subtle.verify('HMAC', key, signature, encoder.encode(provided));
}

async function sessionKey(secret: string, password: string) {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    'HKDF',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(password),
      info: encoder.encode(sessionType),
    },
    material,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  );
}

async function signIn(
  request: Request,
  url: URL,
  password: string,
  secret: string,
  limiter: NonNullable<CloudflareEnv['LOGIN_RATE_LIMIT']>,
  budget: CloudflareEnv['LOGIN_BUDGET'],
) {
  if (request.method === 'GET') return signInPage();
  if (request.method !== 'POST')
    return new Response(null, {
      status: 405,
      headers: { Allow: 'GET, POST', 'Cache-Control': noStore },
    });
  if (request.headers.get('Origin') !== url.origin)
    return signInPage(403, 'Open Short Final directly to sign in.');

  const source = request.headers.get('CF-Connecting-IP') || 'unknown';
  try {
    const { success } = await limiter.limit({ key: source });
    if (!success)
      return signInPage(429, 'Too many attempts. Try again in a minute.', 60);
  } catch {
    return signInPage(503, 'Sign-in is temporarily unavailable.');
  }

  if (
    request.headers.get('Content-Type')?.split(';')[0] !==
    'application/x-www-form-urlencoded'
  )
    return signInPage(415, 'Use the password form to sign in.');
  let candidate: string | null;
  try {
    candidate = new URLSearchParams(await readLimited(request, 4096)).get(
      'password',
    );
  } catch {
    return signInPage(400, 'Use the password form to sign in.');
  }
  try {
    const wait = await loginRetryAfter(budget, source, secret);
    if (wait)
      return signInPage(
        429,
        `Too many attempts. Try again in ${wait} second${wait === 1 ? '' : 's'}.`,
        wait,
      );
  } catch {
    return signInPage(503, 'Sign-in is temporarily unavailable.');
  }
  if (
    !candidate ||
    candidate.length > 256 ||
    !(await matchesPassword(candidate, password))
  )
    return signInPage(401, 'That password didn’t match. Try again.');

  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: sessionType })
    .setIssuer(url.origin)
    .setAudience(sessionAudience)
    .setSubject('guest:' + crypto.randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + sessionSeconds)
    .sign(await sessionKey(secret, password));
  return new Response(null, {
    status: 303,
    headers: {
      'Cache-Control': noStore,
      Location: '/',
      'Set-Cookie': `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${sessionSeconds}`,
    },
  });
}

async function sessionUser(
  request: Request,
  url: URL,
  password: string,
  secret: string,
) {
  const prefix = cookieName + '=';
  const cookie = request.headers
    .get('Cookie')
    ?.split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix));
  if (cookie && cookie.length < 2048) {
    try {
      const key = await sessionKey(secret, password);
      const { payload } = await jwtVerify(cookie.slice(prefix.length), key, {
        algorithms: ['HS256'],
        typ: sessionType,
        issuer: url.origin,
        audience: sessionAudience,
        requiredClaims: ['iat', 'exp', 'sub'],
        maxTokenAge: sessionSeconds,
      });
      if (payload.sub?.startsWith('guest:')) return payload.sub;
    } catch {
      // Expired or invalid sessions use the same signed-out response.
    }
  }
}

export async function passwordAccess(
  request: Request,
  url: URL,
  env: CloudflareEnv,
): Promise<string | Response> {
  const password = env.SHORTFINAL_PASSWORD;
  const secret = env.SHORTFINAL_SESSION_SECRET;
  const limiter = env.LOGIN_RATE_LIMIT;
  const invalidPassword =
    !password || password.trim().length === 0 || password.length > 256;
  const invalidSecret = !secret || secret.length < 32;
  if (
    invalidPassword ||
    invalidSecret ||
    !limiter ||
    (url.pathname === signInPath && !env.LOGIN_BUDGET)
  ) {
    if (url.pathname === signInPath && request.method === 'GET') {
      const invalid = [];
      if (invalidPassword) invalid.push('SHORTFINAL_PASSWORD');
      if (invalidSecret) invalid.push('SHORTFINAL_SESSION_SECRET');
      if (!limiter) invalid.push('LOGIN_RATE_LIMIT');
      if (!env.LOGIN_BUDGET) invalid.push('LOGIN_BUDGET');
      console.error('sign_in_configuration_invalid', invalid.join(','));
    }
    return signInPage(503, 'Sign-in is temporarily unavailable.');
  }

  if (url.pathname === signInPath)
    return signIn(request, url, password, secret, limiter, env.LOGIN_BUDGET);

  const user = await sessionUser(request, url, password, secret);
  if (user) return user;

  if (
    request.method === 'GET' &&
    !url.pathname.startsWith('/api/') &&
    (url.pathname === '/' ||
      request.headers.get('Sec-Fetch-Mode') === 'navigate')
  )
    return new Response(null, {
      status: 303,
      headers: { 'Cache-Control': noStore, Location: signInPath },
    });
  return new Response('Short Final sign-in required.', {
    status: 401,
    headers: { 'Cache-Control': noStore },
  });
}
