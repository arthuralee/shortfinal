import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RadioEnv } from '../../../env.ts';
import { createOpenAIRequest } from '../request.ts';
import { RadioUsage } from '../../../radio-usage.ts';

const player = 'a'.repeat(64);
const lease = '00000000-0000-0000-0000-000000000001';
const key = 'mock-key';
const consumeJson = async (response: Response) => response.json();

function coordinator(
  reserve: () => Response | Promise<Response>,
  events: string[],
): RadioEnv {
  return {
    RADIO_BUDGET: {
      getByName() {
        return {
          async fetch(request) {
            const operation = new URL(request.url).pathname;
            if (operation === '/reserve') {
              events.push('reserve');
              assert.equal(await request.text(), player);
              return reserve();
            }
            assert.equal(operation, '/release');
            assert.equal(await request.text(), lease);
            events.push('release');
            return new Response();
          },
        };
      },
    },
  };
}

test('every paid radio operation stops at a denied reservation', async (t) => {
  const events: string[] = [];
  const usage = new RadioUsage(undefined);
  const env = coordinator(
    () => new Response('radio_budget_exhausted', { status: 429 }),
    events,
  );
  const provider = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('The provider must not be called');
  });
  const request = createOpenAIRequest({
    env,
    key,
    player,
    signal: new AbortController().signal,
    usage,
  });
  for (const operation of ['transcription', 'synthesis', 'dialogue'] as const)
    await assert.rejects(request(operation, '{}', 1000, consumeJson), {
      code: 'radio_budget_exhausted',
    });
  assert.equal(provider.mock.callCount(), 0);
  assert.deepEqual(events, ['reserve', 'reserve', 'reserve']);
  assert.deepEqual(usage.headers(), {});
});

test('cancelling during reservation releases the lease before any paid request', async (t) => {
  const events: string[] = [];
  const usage = new RadioUsage(undefined);
  const pending = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  const env = coordinator(() => {
    started.resolve();
    return pending.promise;
  }, events);
  const controller = new AbortController();
  const provider = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('The provider must not be called');
  });
  const request = createOpenAIRequest({
    env,
    key,
    player,
    signal: controller.signal,
    usage,
  });
  const result = request('dialogue', '{}', 1000, consumeJson);
  await started.promise;
  controller.abort();
  pending.resolve(new Response(lease));
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(provider.mock.callCount(), 0);
  assert.deepEqual(events, ['reserve', 'release']);
  assert.deepEqual(usage.headers(), {});
});

test('provider and decoder failures each release one lease and record one attempt', async (t) => {
  const events: string[] = [];
  const usage = new RadioUsage(undefined);
  const env = coordinator(() => new Response(lease), events);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(events.at(-1), 'reserve');
    assert.equal(init.headers.Authorization, 'Bearer ' + key);
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    events.push('provider');
    if (++calls === 1) return new Response(null, { status: 429 });
    return Response.json({ text: 'Affirm' });
  });
  const request = createOpenAIRequest({
    env,
    key,
    player,
    signal: new AbortController().signal,
    usage,
  });

  await assert.rejects(request('dialogue', '{}', 1000, consumeJson), {
    code: 'provider_rate_limit',
  });
  await assert.rejects(
    request('synthesis', '{}', 1000, async () => {
      throw new Error('Invalid response');
    }),
    { message: 'Invalid response' },
  );
  assert.deepEqual(await request('dialogue', '{}', 1000, consumeJson), {
    text: 'Affirm',
  });
  assert.deepEqual(events, [
    'reserve',
    'provider',
    'release',
    'reserve',
    'provider',
    'release',
    'reserve',
    'provider',
    'release',
  ]);
  assert.deepEqual(JSON.parse(usage.headers()['X-Radio-Usage']), {
    dialogue: 2,
    synthesis: 1,
    failures: 2,
    unpricedAttempts: 3,
  });
});
