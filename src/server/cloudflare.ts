import type { CloudflareEnv } from './env.ts';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { passwordAccess } from './password-access.ts';
import { voiceAPI } from './voice.ts';

export { RadioBudget } from './radio-budget-object.ts';

const keySets = new Map();

export function accessIdentity(env: CloudflareEnv) {
  const team = env.CF_ACCESS_TEAM_DOMAIN;
  const audience = env.CF_ACCESS_AUD;
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team ?? '') || !audience)
    return null;
  const issuer = 'https://' + team;
  if (!keySets.has(issuer)) {
    keySets.set(
      issuer,
      createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)),
    );
  }
  return { issuer, audience, keys: keySets.get(issuer) };
}

function reject(body: string, status: number) {
  return new Response(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function accessUser(
  request: Request,
  env: CloudflareEnv,
  resolveIdentity: typeof accessIdentity,
) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return reject('Cloudflare Access sign-in required.', 401);
  const identity = resolveIdentity(env);
  if (!identity) return reject('Cloudflare Access is not configured.', 503);
  try {
    const { payload } = await jwtVerify(token, identity.keys, {
      issuer: identity.issuer,
      audience: identity.audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub'],
    });
    if (
      payload.type !== 'app' ||
      !payload.sub ||
      typeof payload.email !== 'string' ||
      !payload.email
    )
      return reject('Browser sign-in required.', 403);
    return payload.sub;
  } catch {
    return reject('Invalid Cloudflare Access session.', 403);
  }
}

export function makeWorker(resolveIdentity = accessIdentity) {
  return {
    async fetch(
      request: Request,
      env: CloudflareEnv,
      ctx?: { waitUntil(promise: Promise<void>): void },
    ) {
      const url = new URL(request.url);
      const passwordMode = env.SHORTFINAL_PASSWORD !== undefined;
      const user = passwordMode
        ? await passwordAccess(request, url, env)
        : await accessUser(request, env, resolveIdentity);
      if (user instanceof Response) return user;

      const path = url.pathname;
      if (path.startsWith('/api/radio/')) {
        return voiceAPI(
          request,
          {
            ...env,
            radioBudgetRequired: true,
            waitForRadioRelease: ctx && ((release) => ctx.waitUntil(release)),
          },
          user,
        );
      }
      if (path.startsWith('/api/')) return reject('Not found.', 404);
      if (request.method !== 'GET' && request.method !== 'HEAD')
        return reject('Method not allowed.', 405);
      const asset = await env.ASSETS.fetch(request);
      if (!passwordMode) return asset;
      const privateAsset = new Response(asset.body, asset);
      privateAsset.headers.set('Cache-Control', 'private, no-cache');
      return privateAsset;
    },
  };
}

export default makeWorker();
