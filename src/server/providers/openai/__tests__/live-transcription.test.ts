import { encodeRoster } from '../../../../radio/transcription-roster.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { RadioUsage } from '../../../radio-usage.ts';
import { serveLiveTranscription } from '../live-transcription.ts';

const player = 'a'.repeat(64);
const lease = '00000000-0000-0000-0000-000000000001';
const key = 'test-only-provider-key';
const start = { type: 'start', scenario: 'sfoPacific' };
const commit = { type: 'commit' };
const prefix = 'conversation.item.input_audio_transcription.';

class Socket extends EventTarget {
  readyState = 1;
  binaryType: BinaryType = 'blob';
  readonly sent = [];
  readonly firstSend = Promise.withResolvers<void>();
  readonly closed = Promise.withResolvers<void>();

  send(data: string) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(data));
    this.firstSend.resolve();
  }

  receive(value: object) {
    const data = value instanceof ArrayBuffer ? value : JSON.stringify(value);
    this.dispatchEvent(new MessageEvent('message', { data }));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
    this.closed.resolve();
  }
}

function connection(t: TestContext, budgetCode?: string) {
  const client = new Socket();
  const upstream = new Socket();
  const controller = new AbortController();
  const released = Promise.withResolvers<void>();
  const events: string[] = [];
  const log = t.mock.method(console, 'info', () => {});
  const usage = new RadioUsage(
    JSON.stringify({ liveTranscription: { micMinute: 0.06 } }),
  );
  serveLiveTranscription(client, {
    key,
    player,
    signal: controller.signal,
    usage,
    env: {
      RADIO_BUDGET: {
        getByName: () => ({
          async fetch(request) {
            const operation = new URL(request.url).pathname;
            if (operation === '/reserve') {
              assert.equal(await request.text(), player);
              events.push('reserve');
              return budgetCode
                ? new Response(budgetCode, { status: 429 })
                : new Response(lease);
            }
            assert.equal(operation, '/release');
            assert.equal(await request.text(), lease);
            events.push('release');
            released.resolve();
            return new Response();
          },
        }),
      },
      async connectRealtime(url, headers) {
        assert.equal(events.at(-1), 'reserve');
        assert.equal(
          url,
          'wss://api.openai.com/v1/realtime?intent=transcription',
        );
        assert.equal(headers.Authorization, 'Bearer ' + key);
        assert.equal(headers['OpenAI-Safety-Identifier'], player);
        events.push('connect');
        return upstream;
      },
    },
  });
  return { client, upstream, controller, events, log, released, usage };
}

function delta(item_id: string, delta: string, content_index = 0) {
  return { type: prefix + 'delta', item_id, content_index, delta };
}

function completed(item_id: string, transcript: string, usage?: object) {
  return {
    type: prefix + 'completed',
    item_id,
    content_index: 0,
    transcript,
    usage,
  };
}

test('live transcription configures OpenAI, streams PCM and finalizes only the committed item', async (t) => {
  const { client, upstream, events, log } = connection(t);
  const frame = new ArrayBuffer(4_800);
  new DataView(frame).setInt16(0, -1234, true);
  client.receive({
    ...start,
    roster: encodeRoster(['SINGAPORE 32']),
    prompt: 'untrusted',
    model: 'untrusted',
  });
  client.receive(frame);
  assert.equal(client.binaryType, 'arraybuffer');
  await upstream.firstSend.promise;
  assert.equal(upstream.sent.length, 1);
  const { type, session } = upstream.sent[0];
  assert.equal(type, 'session.update');
  assert.equal(session.type, 'transcription');
  const { format, transcription, turn_detection } = session.audio.input;
  assert.deepEqual(format, { type: 'audio/pcm', rate: 24_000 });
  assert.deepEqual(transcription.languages, ['en']);
  assert.equal(transcription.model, 'gpt-live-transcribe');
  assert.equal(transcription.delay, 'low');
  assert.match(transcription.prompt, /San Francisco Tower/);
  assert.match(transcription.prompt, /SINGAPORE 32 \(Singapore thirty two\)/);
  assert.doesNotMatch(transcription.prompt, /untrusted|JetBlue|United|28R/i);
  assert.equal(turn_detection, null);

  upstream.receive({ type: 'session.updated' });
  assert.deepEqual(upstream.sent[1], {
    type: 'input_audio_buffer.append',
    audio: Buffer.from(frame).toString('base64'),
  });
  upstream.receive(completed('current', 'premature'));
  upstream.receive(delta('current', 'unrelated content', 1));
  upstream.receive(delta('current', 'Singapore'));
  client.receive(frame);
  upstream.receive(delta('current', ' three two'));
  assert.deepEqual(client.sent, [
    { type: 'partial', text: 'Singapore' },
    { type: 'partial', text: 'Singapore three two' },
  ]);

  client.receive(commit);
  assert.deepEqual(upstream.sent.at(-1), {
    type: 'input_audio_buffer.commit',
  });
  upstream.receive(completed('other', 'Wrong item', { seconds: 12 }));
  upstream.receive(
    completed('current', 'Singapore 32', {
      input_tokens: 30,
      output_tokens: 5,
      input_token_details: { audio_tokens: 20 },
      upstream_identifier: 'sensitive',
    }),
  );
  assert.equal(client.sent.length, 2);
  upstream.receive({
    type: 'input_audio_buffer.committed',
    item_id: 'current',
  });
  await client.closed.promise;
  upstream.receive(delta('current', 'late'));

  assert.equal(events.join(','), 'reserve,connect,release');
  assert.equal(upstream.readyState, 3);
  assert.equal(client.sent.length, 3);
  assert.deepEqual(client.sent[2], {
    type: 'final',
    text: 'Singapore 32',
    usage: {
      transcription: 1,
      inputTokens: 30,
      outputTokens: 5,
      audioInputTokens: 20,
      micSeconds: 0.2,
      estimatedUsd: 0.0002,
    },
  });
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(
    JSON.stringify(log.mock.calls[0].arguments),
    /Singapore|sensitive|current/,
  );
});

test('a commit queued during provider setup follows the queued audio', async (t) => {
  const { client, upstream } = connection(t);
  client.receive(start);
  client.receive(new ArrayBuffer(2_400));
  client.receive(new ArrayBuffer(2_400));
  client.receive(commit);
  await upstream.firstSend.promise;
  assert.equal(upstream.sent.length, 1);
  upstream.receive({ type: 'session.updated' });
  assert.deepEqual(
    upstream.sent.slice(1).map((event) => event.type),
    [
      'input_audio_buffer.append',
      'input_audio_buffer.append',
      'input_audio_buffer.commit',
    ],
  );
  upstream.receive({
    type: 'input_audio_buffer.committed',
    item_id: 'current',
  });
  upstream.receive(completed('other', 'Wrong item'));
  upstream.receive(completed('current', ''));
  await client.closed.promise;
  assert.equal(client.sent.length, 1);
  assert.equal(client.sent[0].type, 'final');
  assert.equal(client.sent[0].text, '');
});

test('a denied budget does not connect to OpenAI or report a paid attempt', async (t) => {
  const code = 'radio_budget_exhausted';
  const { client, upstream, events, log } = connection(t, code);
  client.receive(start);
  await client.closed.promise;
  assert.deepEqual(events, ['reserve']);
  assert.deepEqual(client.sent, [{ type: 'error', code }]);
  assert.equal(upstream.sent.length, 0);
  assert.equal(log.mock.callCount(), 0);
});

test('client protocol violations terminate the one-turn socket', async (t) => {
  const cases = [
    [
      'unknown scenario',
      [{ ...start, scenario: 'unknown' }],
      'invalid_scenario',
    ],
    [
      'unregistered flight',
      [{ ...start, roster: encodeRoster(['SINGAPORE 32', 'invalid']) }],
      'invalid_roster',
    ],
    ['malformed roster', [{ ...start, roster: '%xx' }], 'invalid_roster'],
    ['audio before start', [new ArrayBuffer(4_800)], 'invalid_audio'],
    ['empty turn', [start, commit], 'invalid_audio'],
    ['odd PCM frame', [start, new ArrayBuffer(4_801)], 'invalid_audio'],
    ['oversized PCM frame', [start, new ArrayBuffer(9_602)], 'audio_too_large'],
    [
      'oversized turn',
      [
        start,
        ...Array.from({ length: 90 }, () => new ArrayBuffer(9_600)),
        new ArrayBuffer(2),
      ],
      'audio_too_large',
    ],
    ['duplicate start', [start, start], 'invalid_live_transcription'],
    [
      'duplicate commit',
      [start, new ArrayBuffer(4_800), commit, commit],
      'invalid_live_transcription',
    ],
    [
      'audio after commit',
      [start, new ArrayBuffer(4_800), commit, new ArrayBuffer(2)],
      'invalid_live_transcription',
    ],
  ] as const;

  for (const [name, messages, code] of cases) {
    await t.test(name, async (child) => {
      const { client, upstream, events } = connection(child);
      for (const event of messages) client.receive(event);
      await client.closed.promise;
      assert.deepEqual(client.sent, [{ type: 'error', code }]);
      assert.equal(upstream.sent.length, 0);
      assert.deepEqual(
        events,
        messages[0] === start ? ['reserve', 'release'] : [],
      );
    });
  }
});

test('disconnect cancels an active turn and releases its lease', async (t) => {
  const { client, upstream, events, log, released, usage } = connection(t);
  client.receive(start);
  await upstream.firstSend.promise;
  upstream.receive({ type: 'session.updated' });
  client.receive(new ArrayBuffer(4_800));
  client.close();
  await released.promise;
  await upstream.closed.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['reserve', 'connect', 'release']);
  assert.deepEqual(client.sent, []);
  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(usage.headers()['X-Radio-Usage']), {
    transcription: 1,
    micSeconds: 0.1,
    failures: 1,
    estimatedUsd: 0.0001,
  });
});

test('an idle client closes without reserving quota', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, events } = connection(t);
  t.mock.timers.tick(59_999);
  assert.equal(client.readyState, 1);
  t.mock.timers.tick(1);
  await client.closed.promise;
  assert.deepEqual(client.sent, [{ type: 'error', code: 'provider_timeout' }]);
  assert.deepEqual(events, []);
});

for (const stage of ['capture', 'completion']) {
  test(`a stalled ${stage} times out and reports only numeric usage`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { client, upstream, events } = connection(t);
    client.receive(start);
    await upstream.firstSend.promise;
    upstream.receive({ type: 'session.updated' });
    client.receive(new ArrayBuffer(4_800));
    if (stage === 'completion') client.receive(commit);
    t.mock.timers.tick(stage === 'capture' ? 18_000 : 8_500);
    await client.closed.promise;
    assert.deepEqual(events, ['reserve', 'connect', 'release']);
    assert.deepEqual(client.sent, [
      {
        type: 'error',
        code: 'provider_timeout',
        usage: {
          transcription: 1,
          micSeconds: 0.1,
          failures: 1,
          estimatedUsd: 0.0001,
        },
      },
    ]);
  });
}
