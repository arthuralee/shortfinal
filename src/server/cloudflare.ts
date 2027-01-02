import type { CloudflareEnv } from './env.ts';
import { savePlaySession } from './play-sessions.ts';
import { passwordAccess } from './password-access.ts';
import { voiceAPI } from './voice.ts';

export { PlaySessions } from './legacy-play-sessions.ts';
export { LoginBudget } from './login-budget.ts';
export { RadioBudget } from './radio-budget-object.ts';

function reject(body: string, status: number) {
  return new Response(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export default {
  async fetch(
    request: Request,
    env: CloudflareEnv,
    ctx?: { waitUntil(promise: Promise<void>): void },
  ) {
    const url = new URL(request.url);
    const user = await passwordAccess(request, url, env);
    if (user instanceof Response) return user;

    const path = url.pathname;
    if (path === '/api/play-sessions')
      return savePlaySession(request, env, user);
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
    const privateAsset = new Response(asset.body, asset);
    privateAsset.headers.set('Cache-Control', 'private, no-cache');
    return privateAsset;
  },
};
