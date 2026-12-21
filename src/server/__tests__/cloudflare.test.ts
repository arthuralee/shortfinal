import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { makeWorker } from '../cloudflare.ts';

const issuer = 'https://test.cloudflareaccess.com',
  audience = 'the-game';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const worker = makeWorker(() => ({ issuer, audience, keys: publicKey }));
const env = { ASSETS: { fetch: () => new Response('game asset') } };
const request = (path, headers = {}) =>
  new Request('https://game.example' + path, { headers });
const token = (aud = audience, type = 'app', expiry = '5m') =>
  new SignJWT({ email: 'test@example.com', type })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer)
    .setAudience(aud)
    .setSubject('authenticated-player')
    .setIssuedAt()
    .setExpirationTime(expiry)
    .sign(privateKey);
const authenticated = await token();
for (const p of [
  '/',
  '/debug/',
  '/assets/game.js',
  '/api/radio/status',
  '/api/radio/live',
]) {
  assert.equal(
    (
      await worker.fetch(
        request(p, { 'oai-authenticated-user-id': 'spoof' }),
        env,
      )
    ).status,
    401,
  );
  for (const invalid of [
    'forged',
    await token('wrong-app'),
    await token(audience, 'org'),
    await token(audience, 'app', '-5m'),
  ]) {
    assert.equal(
      (
        await worker.fetch(
          request(p, { 'Cf-Access-Jwt-Assertion': invalid }),
          env,
        )
      ).status,
      403,
    );
  }
}
const headers = { 'Cf-Access-Jwt-Assertion': authenticated };
assert.equal(
  await (await worker.fetch(request('/', headers), env)).text(),
  'game asset',
);
assert.equal(
  (
    await (
      await worker.fetch(request('/api/radio/status', headers), env)
    ).json()
  ).enabled,
  false,
);
assert.equal(
  (await worker.fetch(request('/api/unknown', headers), env)).status,
  404,
);
console.log(
  'Cloudflare Access: game assets and radio require a signed, current, app-specific user token.',
);
