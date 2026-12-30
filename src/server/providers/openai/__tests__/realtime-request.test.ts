import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withRealtime } from '../request.ts';
import { RadioUsage } from '../../../radio-usage.ts';

function connection() {
  const calls: string[] = [];
  const socket = Object.assign(new EventTarget(), {
    readyState: 1,
    binaryType: 'blob' as BinaryType,
    send() {
      assert.fail('unexpected send');
    },
    close: () => calls.push('close'),
  });
  const abort = new AbortController();
  const usage = new RadioUsage(
    JSON.stringify({
      realtimeSynthesis: {
        inputMillion: 1,
        outputMillion: 2,
        audioOutputMillion: 20,
      },
      synthesis: { speechMinute: 99 },
    }),
  );
  const env = {
    RADIO_BUDGET: {
      getByName: () => ({
        fetch: async (req: Request) => {
          const op = new URL(req.url).pathname;
          calls.push(op);
          return new Response(op === '/reserve' ? crypto.randomUUID() : 'ok');
        },
      }),
    },
    connectRealtime: async (url: string, headers: Record<string, string>) => {
      assert.equal(url, 'wss://api.openai.com/v1/realtime?model=voice');
      assert.equal(headers.Authorization, 'Bearer example');
      assert.equal(headers['OpenAI-Safety-Identifier'], 'a'.repeat(64));
      calls.push('connect');
      return socket;
    },
  };
  const options = {
    env,
    usage,
    signal: abort.signal,
    key: 'example',
    player: 'a'.repeat(64),
  };
  return { abort, options, socket, calls };
}
test('one live audio turn pays for one operation and uses the actual model rate', async () => {
  const { options, calls } = connection();
  const value = await withRealtime(
    options,
    'realtimeSynthesis',
    'voice',
    500,
    async (_, attempt) => {
      attempt.record({
        input_tokens: 10,
        output_tokens: 6,
        output_token_details: { audio_tokens: 5 },
      });
      attempt.quantities.speechSeconds = 2;
      return 'approved';
    },
  );
  assert.equal(value, 'approved');
  assert.deepEqual(calls, ['/reserve', 'connect', 'close', '/release']);
  const report = JSON.parse(options.usage.headers()['X-Radio-Usage']);
  assert.equal(report.synthesis, 1);
  assert.equal(report.audioOutputTokens, 5);
  assert(Math.abs(report.estimatedUsd - 0.000112) < 1e-12);
});
for (const cause of ['cancel', 'close', 'timeout', 'error']) {
  test('live request releases its lease on ' + cause, async () => {
    const { abort, options, socket, calls } = connection();
    let consumerSignal: AbortSignal | undefined;
    await assert.rejects(
      withRealtime(
        options,
        'realtimeSynthesis',
        'voice',
        cause === 'timeout' ? 20 : 500,
        async (_, a, signal) => {
          consumerSignal = signal;
          if (cause === 'cancel') abort.abort();
          else if (cause !== 'timeout') socket.dispatchEvent(new Event(cause));
          return new Promise(() => {});
        },
      ),
    );
    assert.equal(consumerSignal?.aborted, true);
    assert.deepEqual(calls, ['/reserve', 'connect', 'close', '/release']);
    assert.equal(
      JSON.parse(options.usage.headers()['X-Radio-Usage']).failures,
      1,
    );
  });
}
test('denied live requests never connect to the provider', async () => {
  const { options, calls } = connection();
  await assert.rejects(
    withRealtime(
      { ...options, env: { ...options.env, RADIO_PLAYER_DAILY_LIMIT: '0' } },
      'realtimeSynthesis',
      'voice',
      50,
      async () => {},
    ),
    /radio_budget_exhausted/,
  );
  assert.deepEqual(calls, []);
});
