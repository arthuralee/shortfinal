import { once } from 'node:events';
import { ServerResponse } from 'node:http';
import https from 'node:https';
import { WebSocket, WebSocketServer } from 'ws';
import { previewHeaders, previewURL } from './preview-headers.mjs';

export async function connectRealtime(url, headers, signal) {
  signal.throwIfAborted();
  if (new URL(url).protocol !== 'wss:')
    throw new Error('Realtime requires a secure WebSocket');

  // ws otherwise uses its own TLS connection, which bypasses Node's proxy settings.
  const socket = new WebSocket(url, {
    agent: https.globalAgent,
    allowSynchronousEvents: false,
    headers,
    handshakeTimeout: 10_000,
    maxPayload: 1024 * 1024,
    perMessageDeflate: false,
  });
  socket.binaryType = 'arraybuffer';
  // ws uses EventEmitter and can emit errors between application listeners.
  socket.on('error', () => {});
  const abort = () => socket.terminate();
  signal.addEventListener('abort', abort, { once: true });
  socket.once('close', () => signal.removeEventListener('abort', abort));
  await once(socket, 'open', { signal });
  return socket;
}

export function attachPreviewRealtime(server, worker, env, port) {
  const realtime = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    maxPayload: 64 * 1024,
  });
  server.on('upgrade', async (req, socket, head) => {
    const abort = new AbortController();
    socket.once('close', () => abort.abort());
    socket.on('error', () => abort.abort());
    let websocket;
    try {
      const url = previewURL(req, port, env.OPENAI_API_KEY);
      if (!url)
        return await reply(req, socket, new Response(null, { status: 403 }));
      if (url.pathname !== '/api/radio/live') {
        return await reply(req, socket, new Response(null, { status: 404 }));
      }
      if (req.method !== 'GET') {
        return await reply(req, socket, new Response(null, { status: 405 }));
      }
      if (req.headers.upgrade?.toLowerCase() !== 'websocket') {
        return await reply(req, socket, new Response(null, { status: 400 }));
      }
      if (
        req.headers.origin !== url.origin ||
        req.headers['sec-fetch-site'] === 'cross-site'
      ) {
        return await reply(req, socket, new Response(null, { status: 403 }));
      }

      const headers = previewHeaders(req.headers);
      headers.set('upgrade', 'websocket');
      let accepted = false;
      const response = await worker.fetch(
        new Request(url, { headers, signal: abort.signal }),
        {
          ...env,
          acceptRealtime(start) {
            if (accepted) throw new Error('Realtime upgrade already accepted');
            accepted = true;
            if (!abort.signal.aborted) {
              realtime.handleUpgrade(req, socket, head, (ws) => {
                websocket = ws;
                ws.binaryType = 'arraybuffer';
                ws.on('error', () => {});
                start(ws);
              });
            }
            return new Response(null);
          },
        },
      );
      if (!accepted) await reply(req, socket, response);
      else await response.body?.cancel();
    } catch {
      if (websocket) websocket.close(1011, 'Preview error');
      else if (!socket.destroyed) {
        await reply(
          req,
          socket,
          new Response('Preview error', { status: 500 }),
        ).catch(() => socket.destroy());
      }
    }
  });
}

async function reply(req, socket, response) {
  const body = response.body ? Buffer.from(await response.arrayBuffer()) : null;
  if (socket.destroyed || !socket.writable) return;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  const headers = Object.fromEntries(response.headers);
  delete headers['transfer-encoding'];
  res.writeHead(response.status, {
    ...headers,
    connection: 'close',
    'content-length': body?.length ?? 0,
  });
  res.end(body, () => socket.end());
}
