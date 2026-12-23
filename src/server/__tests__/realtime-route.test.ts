import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voiceAPI } from '../voice.ts';
import type { RadioEnv } from '../env.ts';

const origin = 'https://radio.test';
const url = origin + '/api/radio/';
const env: RadioEnv = {
  OPENAI_API_KEY: 'mock-key',
  connectRealtime: async () => {
    throw Error('no paid calls');
  },
};
const upgrade = (extra = {}) =>
  new Request(url + 'live', {
    headers: { origin, upgrade: 'websocket', ...extra },
  });

test('only authenticated, same-origin websocket upgrades can open a live microphone', async () => {
  let accepted = 0;
  const app = {
    ...env,
    acceptRealtime: () => {
      accepted++;
      return new Response(null);
    },
  };
  const player = 'pilot';
  assert.equal((await voiceAPI(upgrade(), app, null)).status, 401);
  assert.equal(
    (await voiceAPI(upgrade({ origin: 'https://elsewhere.test' }), app, player))
      .status,
    403,
  );
  assert.equal(
    (await voiceAPI(upgrade({ 'sec-fetch-site': 'cross-site' }), app, player))
      .status,
    403,
  );
  assert.equal(
    (await voiceAPI(upgrade(), { ...app, OPENAI_API_KEY: '' }, player)).status,
    503,
  );
  assert.equal(
    (await voiceAPI(upgrade({ upgrade: 'invalid' }), app, player)).status,
    400,
  );
  assert.equal(
    (
      await voiceAPI(
        upgrade(),
        { ...app, RADIO_LIVE_TRANSCRIPTION: 'false' },
        player,
      )
    ).status,
    400,
  );
  assert.equal(accepted, 0);
  assert.equal((await voiceAPI(upgrade(), app, player)).status, 200);
  assert.equal(accepted, 1);
});
test('realtime features announce the selected models and roll back independently', async () => {
  const status = async (settings: RadioEnv) =>
    (
      await voiceAPI(
        new Request(url + 'status'),
        { ...env, ...settings },
        'pilot',
      )
    ).json();
  const configured = await status({});
  assert.equal(configured.transcription, 'gpt-live-transcribe');
  assert.equal(configured.voice, 'gpt-realtime-2.1');
  assert.equal(configured.controllerVoice, 'gpt-realtime-2.1-mini');
  assert.equal(configured.speculative, true);
  assert.equal(
    (await status({ RADIO_SPECULATIVE: 'false' })).speculative,
    false,
  );
  const upload = await status({ RADIO_LIVE_TRANSCRIPTION: 'false' });
  assert.equal(upload.voice, configured.voice);
  assert.equal(upload.transcription, 'gpt-4o-transcribe');
  assert.equal(upload.speculative, false);
  const buffered = await status({
    RADIO_REALTIME_VOICE: 'false',
    RADIO_STREAM_PLAYBACK: 'false',
  });
  assert.equal(buffered.liveTranscription, true);
  assert.equal(buffered.voice, 'gpt-audio-1.5');
  assert.equal(buffered.controllerVoice, buffered.voice);
  assert.equal(buffered.streamPlayback, false);
});
test('transport upgrade failure takes a separately budgeted fallback, but a quota denial cannot retry', async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    return new Response(null, { status: 429 });
  });
  const request = () =>
    new Request(url + 'readback', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        scenario: 'sfoPacific',
        id: 'SINGAPORE 32',
        radio: 'land',
        rwy: '28R',
      }),
    });
  const denied = await voiceAPI(
    request(),
    { ...env, RADIO_PLAYER_DAILY_LIMIT: '0' },
    'none',
  );
  assert.equal(denied.status, 429);
  assert.equal(attempts, 0);
  const limited = await voiceAPI(
    request(),
    { ...env, RADIO_PLAYER_DAILY_LIMIT: '1' },
    'limited',
  );
  assert.equal(limited.status, 429);
  assert.equal(attempts, 0);
  assert.equal(JSON.parse(limited.headers.get('x-radio-usage')).synthesis, 1);
  const fallback = await voiceAPI(request(), env, 'fallback');
  assert.equal(JSON.parse(fallback.headers.get('x-radio-usage')).synthesis, 2);
  assert.equal(attempts, 1);
});

test('PCM clients receive complete ordered 24 kHz samples in chunks while WAV clients retain their container', async () => {
  const { readbackResponse } = await import('../readback-response.ts');
  const { wav } = await import('../providers/openai/wav.ts');
  const samples = Uint8Array.from({ length: 96002 }, (_, index) => index % 239);
  const audio = wav([samples], samples.length);
  const response = readbackResponse(audio, {}, 'audio/pcm, audio/wav', true);
  assert.equal(response.headers.get('x-pcm-bytes'), String(samples.length));
  const reader = response.body.getReader();
  let cursor = 0,
    frames = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    assert.equal(value.length % 2, 0);
    assert.deepEqual(value, samples.subarray(cursor, cursor + value.length));
    cursor += value.length;
    frames++;
  }
  assert.equal(cursor, samples.length);
  assert(frames > 1);
  for (const result of [
    readbackResponse(audio, {}, 'audio/pcm', false),
    readbackResponse(audio, {}, 'audio/wav', true),
  ]) {
    assert.equal(result.headers.get('content-type'), 'audio/wav');
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), audio);
  }
});
