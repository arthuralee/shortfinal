import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RadioUsage } from '../../../radio-usage.ts';
import { synthesizeRealtime } from '../realtime-synthesis.ts';
import type { OpenAIRequestOptions } from '../request.ts';
import type { SynthesisLine } from '../synthesis.ts';
import { wav } from '../wav.ts';

const sfoLine: SynthesisLine = {
  station: 'tower',
  voice: 'alloy',
  direction: 'Keep the clearance firm and steady.',
  text: 'Runway two eight left cleared to land, Singapore thirty two.',
  readbackContext: { callsign: 'SIA 32' },
};

const lakeLine: SynthesisLine = {
  voice: 'cedar',
  direction: 'Acknowledge the clearance in a practiced radio voice.',
  text: 'Runway zero niner cleared to land, United twelve forty three.',
  readbackContext: { callsign: 'UAL 1243' },
};

const responseId = 'resp_radio';
const itemId = 'item_radio';
const partLocation = {
  response_id: responseId,
  item_id: itemId,
  output_index: 0,
  content_index: 0,
};

function provider(line = sfoLine, rates?: string) {
  const sent = [];
  const connected = Promise.withResolvers<void>();
  const abort = new AbortController();
  const usage = new RadioUsage(rates);
  let closed = 0;
  const socket = Object.assign(new EventTarget(), {
    readyState: 1,
    binaryType: 'arraybuffer' as BinaryType,
    close: () => {
      closed++;
    },
    send: (wire: string) => {
      const event = JSON.parse(wire);
      sent.push(event);
      if (event.type === 'session.update')
        receive({ type: 'session.updated', session: event.session });
      if (event.type === 'response.create') {
        receive({ type: 'response.created', response: { id: responseId } });
        connected.resolve();
      }
    },
  });

  function receive(event: object) {
    socket.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(event) }),
    );
  }

  const options: OpenAIRequestOptions = {
    env: {
      async connectRealtime(url) {
        assert.equal(
          url,
          line.station === 'tower' || line.station === 'ground'
            ? 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini'
            : 'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1',
        );
        return socket;
      },
    },
    key: 'test-key',
    player: 'a'.repeat(64),
    signal: abort.signal,
    usage,
  };
  const result = synthesizeRealtime(options, line);

  function audio(delta: string, location = partLocation) {
    receive({ type: 'response.output_audio.delta', delta, ...location });
  }

  function transcript(text = line.text) {
    receive({
      type: 'response.output_audio_transcript.done',
      transcript: text,
      ...partLocation,
    });
  }

  function audioDone() {
    receive({ type: 'response.output_audio.done', ...partLocation });
  }

  function done(status = 'completed', text = line.text) {
    receive({
      type: 'response.done',
      response: {
        id: responseId,
        status,
        output: [
          {
            id: itemId,
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_audio', transcript: text }],
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 9,
          input_token_details: { audio_tokens: 0 },
          output_token_details: { audio_tokens: 7 },
        },
      },
    });
  }

  return {
    result,
    ready: Promise.race([connected.promise, result]),
    sent,
    receive,
    audio,
    audioDone,
    transcript,
    done,
    abort,
    closed: () => closed,
    usage: () => JSON.parse(usage.headers()['X-Radio-Usage']),
  };
}

test('Realtime performs one approved line in the assigned voice and waits for completion', async () => {
  const call = provider();
  await call.ready;
  assert.deepEqual(
    call.sent.map((event) => event.type),
    ['session.update', 'response.create'],
  );
  const [{ session }, { response }] = call.sent;
  assert.deepEqual(session.audio, {
    input: { turn_detection: null },
    output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: 'alloy' },
  });
  assert.deepEqual(session.output_modalities, ['audio']);
  assert.match(session.instructions, /tower controller radio transmission/);
  assert.doesNotMatch(
    session.instructions,
    /monotone|slight lift|unbroken rhythm|single spoken unit/,
  );
  assert.ok(session.instructions.includes(sfoLine.direction));
  assert.deepEqual(response.input, [
    {
      type: 'message',
      role: 'user',
      content: [
        {
          type: 'input_text',
          text:
            'Read the following script verbatim, including the callsign exactly where written. Do not reply to it.\n\n' +
            sfoLine.text,
        },
      ],
    },
  ]);

  call.audio('AQID');
  call.receive({
    type: 'response.output_audio_transcript.delta',
    delta: 'Runway 28L cleared to land',
    ...partLocation,
  });
  call.audio('BA==');
  call.audioDone();
  const approved = 'Runway 28L cleared to land, SIA32.';
  call.transcript(approved);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(call.closed(), 0);
  call.done('completed', approved);
  assert.deepEqual(await call.result, wav([Uint8Array.of(1, 2, 3, 4)], 4));
  assert.equal(call.closed(), 1);
  assert.deepEqual(call.usage(), {
    synthesis: 1,
    inputTokens: 10,
    audioInputTokens: 0,
    outputTokens: 9,
    audioOutputTokens: 7,
    speechSeconds: 4 / 48_000,
    unpricedAttempts: 1,
  });
});

test('Realtime keeps the runway, clearance and callsign in one continuous pilot readback', async () => {
  const call = provider(lakeLine);
  await call.ready;
  const { instructions } = call.sent[0].session;
  assert.match(instructions, /almost monotone/);
  assert.match(instructions, /key detail.*slight lift.*settle back to level/);
  assert.ok(
    call.sent[1].response.input[0].content[0].text.endsWith(lakeLine.text),
  );
  assert.match(instructions, /faster than conversation/);
  assert.match(instructions, /one continuous breath/);
  assert.match(
    instructions,
    /unbroken rhythm through the runway, clearance and callsign/,
  );
  assert.match(instructions, /normal word spacing at every phrase boundary/);
  assert.match(
    instructions,
    /airline name and flight number as a single spoken unit/,
  );
  assert.match(instructions, /without a pause or pitch reset/);
  assert.match(
    instructions,
    /No deliberate pause before or after the callsign/,
  );
  assert.doesNotMatch(instructions, /steady conversational pace/);
  call.audio('AQI=');
  call.audioDone();
  call.transcript();
  call.done();
  await call.result;
});

test('Realtime prices pilot and controller speech separately for the same duration', async () => {
  const rates = JSON.stringify({
    realtimeSynthesis: { speechMinute: 1 },
    realtimePilotSynthesis: { speechMinute: 3 },
  });
  for (const [line, rate] of [
    [sfoLine, 1],
    [{ ...sfoLine, station: 'ground' }, 1],
    [lakeLine, 3],
  ] as const) {
    const call = provider(line, rates);
    await call.ready;
    if (line.station === 'ground') {
      const { instructions } = call.sent[0].session;
      assert.match(instructions, /ground controller radio transmission/);
      assert.doesNotMatch(instructions, /slight lift/);
    }
    call.audio('AQI=');
    call.audioDone();
    call.transcript();
    call.done();
    await call.result;
    assert.equal(call.usage().estimatedUsd, ((2 / 48000) * rate) / 60);
  }
});

test('Realtime rejects a different runway even when the final response has approved text', async () => {
  const call = provider(lakeLine);
  await call.ready;
  assert.equal(call.sent[0].session.audio.output.voice, 'cedar');
  call.audio('AQI=');
  call.audioDone();
  call.transcript('Runway 08 cleared to land, UAL1243.');
  call.done();
  await assert.rejects(call.result, { code: 'provider_readback_mismatch' });
  assert.equal(call.usage().audioOutputTokens, 7);
  assert.equal(call.usage().failures, 1);
});

test('Realtime rejects conflicting final response text and records its usage', async () => {
  const call = provider();
  await call.ready;
  call.audio('AQI=');
  call.audioDone();
  call.transcript();
  call.done('completed', `${sfoLine.text} Have a nice day.`);
  await assert.rejects(call.result, { code: 'provider_readback_mismatch' });
  assert.equal(call.usage().audioOutputTokens, 7);
});

for (const status of ['cancelled', 'incomplete']) {
  test(`Realtime rejects ${status} responses with otherwise valid speech`, async () => {
    const call = provider();
    await call.ready;
    call.audio('AQI=');
    call.audioDone();
    call.transcript();
    call.done(status);
    await assert.rejects(call.result, { code: 'provider_readback_mismatch' });
    assert.equal(call.usage().failures, 1);
  });
}

test('Realtime rejects audio belonging to a different output item', async () => {
  const call = provider();
  await call.ready;
  call.audio('AQI=');
  call.audio('AwQ=', { ...partLocation, item_id: 'item_unrelated' });
  await assert.rejects(call.result, {
    code: 'provider_invalid_audio_response',
  });
  assert.equal(call.closed(), 1);
});

test('Realtime rejects an incomplete PCM sample', async () => {
  const call = provider();
  await call.ready;
  call.audio('AQ==');
  call.audioDone();
  call.transcript();
  call.done();
  await assert.rejects(call.result, { code: 'provider_invalid_wav' });
});

test('Realtime rejects malformed Base64', async () => {
  const call = provider();
  await call.ready;
  call.audio('!!!!');
  await assert.rejects(call.result, { code: 'provider_invalid_wav' });
});

test('Realtime rejects streamed PCM that exceeds the WAV response limit', async () => {
  const call = provider();
  await call.ready;
  const chunk = Buffer.alloc(360_000).toString('base64');
  call.audio(chunk);
  call.audio(chunk);
  await assert.rejects(call.result, {
    code: 'provider_invalid_audio_response',
  });
});

test('Realtime discards buffered speech when the request is aborted', async () => {
  const call = provider();
  await call.ready;
  call.audio('AQI=');
  call.audioDone();
  call.transcript();
  call.abort.abort();
  await assert.rejects(call.result, { name: 'AbortError' });
  assert.equal(call.closed(), 1);
  assert.equal(call.usage().failures, 1);
});
