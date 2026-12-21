import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import {
  attachPreviewRealtime,
  connectRealtime,
} from '../preview-realtime.mjs';

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test(
  'local realtime runs the worker with preview identity and an open browser socket',
  { timeout: 5000 },
  async (t) => {
    const server = http.createServer();
    const port = await listen(t, server);
    const origin = `http://127.0.0.1:${port}`;
    let workerRequest;
    let workerSocket;
    const worker = {
      async fetch(request, env) {
        workerRequest = request;
        assert.equal(env.connectRealtime, connectRealtime);
        const accepted = env.acceptRealtime((socket) => {
          workerSocket = socket;
          socket.addEventListener('message', ({ data }) => socket.send(data));
        });
        assert.equal(accepted.status, 200);
        return accepted;
      },
    };
    attachPreviewRealtime(
      server,
      worker,
      { OPENAI_API_KEY: 'test', connectRealtime },
      port,
    );
    const client = new WebSocket(
      `ws://127.0.0.1:${port}/api/radio/live?scenario=lake`,
      {
        origin,
        headers: {
          authorization: 'client',
          cookie: 'client',
          'oai-authenticated-user-id': 'client',
        },
      },
    );
    await once(client, 'open');

    assert.equal(workerRequest.url, `${origin}/api/radio/live?scenario=lake`);
    assert.equal(workerRequest.method, 'GET');
    assert.equal(workerRequest.headers.get('upgrade'), 'websocket');
    assert.equal(workerRequest.headers.get('origin'), origin);
    assert.equal(
      workerRequest.headers.get('oai-authenticated-user-id'),
      'local-preview',
    );
    for (const name of ['authorization', 'cookie', 'sec-websocket-key']) {
      assert.equal(workerRequest.headers.has(name), false);
    }
    assert.equal(workerSocket.readyState, WebSocket.OPEN);
    assert.equal(workerSocket.binaryType, 'arraybuffer');

    client.send(Uint8Array.of(1, 2, 3));
    assert.deepEqual(await once(client, 'message'), [
      Buffer.from([1, 2, 3]),
      true,
    ]);
    client.send('finish');
    assert.deepEqual(await once(client, 'message'), [
      Buffer.from('finish'),
      false,
    ]);

    const aborted = once(workerRequest.signal, 'abort');
    client.send(new Uint8Array(64 * 1024 + 1));
    const [code] = await once(client, 'close');
    assert.equal(code, 1009);
    await aborted;
  },
);

test(
  'local realtime rejects untrusted upgrades and passes through worker failures',
  { timeout: 5000 },
  async (t) => {
    const server = http.createServer();
    const port = await listen(t, server);
    const origin = `http://127.0.0.1:${port}`;
    let workerRequests = 0;
    const worker = {
      async fetch() {
        workerRequests++;
        return Response.json({ code: 'quota' }, { status: 429 });
      },
    };
    attachPreviewRealtime(server, worker, { OPENAI_API_KEY: 'test' }, port);

    for (const [path, options, status] of [
      ['/api/radio/live', {}, 403],
      ['/api/radio/live', { origin: 'http://untrusted.invalid' }, 403],
      [
        '/api/radio/live',
        { origin, headers: { 'sec-fetch-site': 'cross-site' } },
        403,
      ],
      [
        '/api/radio/live',
        {
          origin: 'http://untrusted.invalid',
          headers: { host: 'untrusted.invalid' },
        },
        403,
      ],
      ['/api/radio/readback', { origin }, 404],
      ['/api/radio/live', { origin }, 429],
    ]) {
      const client = new WebSocket(`ws://127.0.0.1:${port}${path}`, options);
      const [, response] = await once(client, 'unexpected-response');
      assert.equal(response.statusCode, status);
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      if (status === 429)
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { code: 'quota' });
      client.on('error', () => {});
      client.terminate();
    }
    assert.equal(workerRequests, 1);
  },
);

test(
  'the secure upstream handshake honors the Node HTTPS proxy without exposing the auth header',
  { timeout: 5000 },
  async (t) => {
    const proxy = http.createServer();
    const port = await listen(t, proxy);
    proxy.on('connect', (_, socket) =>
      socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'),
    );
    const proxyRequest = once(proxy, 'connect');
    const proxyUrl = `http://127.0.0.1:${port}`;
    const moduleUrl = new URL('../preview-realtime.mjs', import.meta.url).href;
    const child = promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
    import assert from 'node:assert/strict';
    import { connectRealtime } from ${JSON.stringify(moduleUrl)};
    await assert.rejects(connectRealtime('wss://realtime.invalid/socket', { authorization: 'Bearer mock' }, new AbortController().signal));
  `,
      ],
      {
        env: {
          ...process.env,
          NODE_USE_ENV_PROXY: '1',
          HTTPS_PROXY: proxyUrl,
          https_proxy: proxyUrl,
          NO_PROXY: '',
          no_proxy: '',
        },
        timeout: 3500,
      },
    );
    const [[request]] = await Promise.all([proxyRequest, child]);
    assert.equal(request.url, 'realtime.invalid:443');
    assert.equal(request.headers.authorization, undefined);
  },
);

test(
  'canceling an upstream handshake closes its connection',
  { timeout: 5000 },
  async (t) => {
    const upstream = net.createServer((socket) => socket.resume());
    const port = await listen(t, upstream);
    const abort = new AbortController();
    const accepted = once(upstream, 'connection');
    const open = connectRealtime(`wss://127.0.0.1:${port}`, {}, abort.signal);
    const [socket] = await accepted;
    const closed = once(socket, 'close');
    abort.abort();
    await assert.rejects(open, { name: 'AbortError' });
    await closed;
  },
);
