import type { RadioEnv } from './env.ts';
import assets from 'virtual:short-final-assets';
import { voiceAPI } from './voice.ts';

export default {
  async fetch(request: Request, env: RadioEnv) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/radio/')) return voiceAPI(request, env);

    const assetPath =
      path === '/'
        ? '/index.html'
        : path === '/debug' || path === '/debug/'
          ? '/debug/index.html'
          : path;
    if (!Object.hasOwn(assets, assetPath))
      return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }

    const asset = assets[assetPath];
    const headers = {
      'Content-Type': asset.type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'HEAD') return new Response(null, { headers });

    const body = asset.base64
      ? Uint8Array.from(atob(asset.base64), (c) => c.charCodeAt(0))
      : asset.text;
    return new Response(body, { headers });
  },
};
