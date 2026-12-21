import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../../session/registry.ts';
import { voiceAPI, wav } from '../voice.ts';

const origin = 'https://usage.shortfinal.example';
const headers = { origin };
const status = new Request(origin + '/api/radio/status');
const env = { OPENAI_API_KEY: 'mock-key' };
const shift = session('sfoPacific');
const state = shift.fresh();
const id = 'SINGAPORE 32';
const transmission = 'Singapore 32, are you there?';

function reply() {
  return new Request(origin + '/api/radio/reply', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      scenario: state.mode,
      dialogue: {
        transmission,
        situation: shift.pilotSituation(state.planes[id]),
      },
    }),
  });
}

function mic(streaming = false, valid = true) {
  const body = new Uint8Array(16);
  if (valid) body.set([26, 69, 223, 163]);
  return new Request(origin + '/api/radio/transcribe', {
    method: 'POST',
    headers: {
      ...headers,
      'X-Short-Final-Scenario': shift.mission.id,
      'Content-Type': 'audio/webm',
      Accept: streaming ? 'text/event-stream' : 'application/json',
    },
    body,
  });
}

function usage(response: Response) {
  const raw = response.headers.get('X-Radio-Usage');
  return raw ? JSON.parse(raw) : null;
}

function usageLogs(context) {
  const rows = [];
  context.mock.method(console, 'info', (entry) => {
    if (entry?.event === 'radio_provider_usage') rows.push(entry.operations);
  });
  return rows;
}

test('records dialogue and generated audio, including rejected speech', async (context) => {
  const logs = usageLogs(context);
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls++;
    if (JSON.parse(init.body).model === 'gpt-4.1-mini') {
      return Response.json({
        usage: { prompt_tokens: 200, completion_tokens: 5 },
        choices: [{ finish_reason: 'stop', message: { content: 'Affirm.' } }],
      });
    }
    const pcm = new Uint8Array(96000);
    return Response.json({
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
        completion_tokens_details: { audio_tokens: 40 },
      },
      choices: [
        {
          finish_reason: 'stop',
          message: {
            audio: {
              transcript: 'Wait.',
              data: Buffer.from(wav([pcm], pcm.length)).toString('base64'),
            },
          },
        },
      ],
    });
  });
  const priced = {
    ...env,
    RADIO_PRICE_USD: JSON.stringify({
      dialogue: { inputMillion: 1, outputMillion: 2 },
      synthesis: { inputMillion: 3, outputMillion: 4, audioOutputMillion: 5 },
    }),
    RADIO_PLAYER_CONCURRENCY: '1',
  };
  assert.equal(
    (await (await voiceAPI(status, priced, 'metrics-user')).json()).speculative,
    false,
  );
  assert.equal(
    (
      await (
        await voiceAPI(
          status,
          { ...priced, RADIO_SPECULATIVE: 'true' },
          'metrics-user',
        )
      ).json()
    ).speculative,
    true,
  );
  const response = await voiceAPI(reply(), priced, 'metrics-user');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    text: 'Affirm, Singapore thirty two.',
    code: 'provider_readback_mismatch',
  });
  assert.equal(calls, 2);
  const { estimatedUsd, ...counts } = usage(response);
  assert.deepEqual(counts, {
    dialogue: 1,
    synthesis: 1,
    failures: 1,
    inputTokens: 300,
    outputTokens: 55,
    audioOutputTokens: 40,
    speechSeconds: 2,
  });
  assert.ok(Math.abs(estimatedUsd - 0.00075) < 1e-12);
  assert.equal(logs[0].dialogue.attempts, 1);
  assert.equal(logs[0].synthesis.failures, 1);
  assert.ok(
    Object.values(logs[0])
      .flatMap(Object.values)
      .every((value) => typeof value === 'number'),
  );
  assert.doesNotMatch(
    JSON.stringify(logs),
    /metrics-user|Singapore|Wait|mock-key/,
  );

  const fallback = await voiceAPI(
    reply(),
    { ...priced, RADIO_PLAYER_DAILY_LIMIT: '1' },
    'one-call-user',
  );
  assert.equal(fallback.status, 200);
  assert.equal((await fallback.json()).code, 'radio_budget_exhausted');
  assert.equal(usage(fallback).synthesis, undefined);
  assert.equal(usage(fallback).dialogue, 1);
  assert.equal(calls, 3);
});

test('meters a live transcription through final usage and releases on cancellation', async (context) => {
  const logs = usageLogs(context);
  let upstream: ReadableStreamDefaultController<Uint8Array>;
  let calls = 0;
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls++;
    if (!init.body.get('stream'))
      return Response.json({
        text: 'JetBlue 217, continue approach.',
        usage: { seconds: 6 },
      });
    return new Response(
      new ReadableStream({
        start: (controller) => {
          upstream = controller;
        },
      }),
      {
        headers: { 'Content-Type': 'text/event-stream' },
      },
    );
  });
  const settings = {
    ...env,
    RADIO_PLAYER_CONCURRENCY: '1',
    RADIO_PLAYER_DAILY_LIMIT: '3',
    RADIO_PRICE_USD: JSON.stringify({ transcription: { micMinute: 0.06 } }),
  };
  const send = (streaming = false, valid = true) =>
    voiceAPI(mic(streaming, valid), settings, 'mic-metrics-user');
  assert.equal((await send(false, false)).status, 400);
  assert.equal(calls, 0);

  const response = await send(true);
  assert.deepEqual(usage(response), { transcription: 1, unpricedAttempts: 1 });
  const reader = response.body.getReader();
  const wire = new TextEncoder(),
    decoder = new TextDecoder();
  const delta =
    'data: {"type":"transcript.text.delta","delta":"JetBlue"}\r\n\r\n';
  upstream.enqueue(wire.encode(delta));
  assert.equal(decoder.decode((await reader.read()).value), delta);

  const concurrent = await send();
  assert.equal(concurrent.status, 429);
  assert.equal((await concurrent.json()).code, 'radio_busy');
  assert.equal(usage(concurrent), null);
  assert.equal(logs.length, 0);

  const final =
    'data: {"type":"transcript.text.done","text":"JetBlue 217, continue approach.","usage":{"seconds":3},"radioUsage":{"estimatedUsd":77}}\r\n\r\n';
  upstream.enqueue(wire.encode(final.slice(0, 23)));
  upstream.enqueue(wire.encode(final.slice(23)));
  const frame = decoder.decode((await reader.read()).value);
  assert.deepEqual(JSON.parse(frame.slice(6)).radioUsage, {
    micSeconds: 3,
    estimatedUsd: 0.003,
  });
  await reader.cancel();
  assert.deepEqual(logs[0], {
    transcription: { attempts: 1, micSeconds: 3, estimatedUsd: 0.003 },
  });

  const early = await send(true);
  assert.equal(early.status, 200);
  await early.body.cancel();
  assert.deepEqual(logs[1], {
    transcription: { attempts: 1, failures: 1, unpricedAttempts: 1 },
  });
  const buffered = await send();
  assert.equal(buffered.status, 200);
  assert.deepEqual(usage(buffered), {
    transcription: 1,
    micSeconds: 6,
    estimatedUsd: 0.006,
  });
  const denied = await send();
  assert.equal((await denied.json()).code, 'radio_budget_exhausted');
  assert.equal(usage(denied), null);
  assert.equal(calls, 3);
});
