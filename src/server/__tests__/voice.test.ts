import { encodeRoster } from '../../radio/transcription-roster.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createOpenAIRadio } from '../providers/openai/radio.ts';
import { RadioUsage } from '../radio-usage.ts';
import { session } from '../../session/registry.ts';
import { authorizeCue, wav, voiceAPI } from '../voice.ts';
const origin = 'https://test.shortfinal.example';
const owner = { 'oai-authenticated-user-id': 'demo-private-user' };
const req = (path, opts: RequestInit = {}) =>
  new Request(origin + path, {
    method: opts.body ? 'POST' : 'GET',
    headers: { ...owner, ...opts.headers },
    body: opts.body,
  });
const scenario = 'sfoPacific';
const line = 'Runway two eight right cleared to land Singapore thirty two.';
const landCue = { scenario, radio: 'land', id: 'SINGAPORE 32', rwy: '28R' };
const takeoffCue = {
  scenario,
  radio: 'takeoff',
  id: 'JETBLUE 2634',
  rwy: '28L',
};
const goCue = { ...landCue, radio: 'goAround', cause: 'ordered' };
function cueStyle(cue: unknown) {
  const authorized = authorizeCue(cue);
  assert(authorized && 'style' in authorized);
  return authorized.style;
}
const landVoice = authorizeCue(landCue).voice;
assert.match(landVoice, /^(?:marin|cedar|coral|verse|echo)$/);
assert.equal(authorizeCue(landCue).text, line);
assert.equal(cueStyle({ ...landCue, radio: 'visual' }), 'checkIn');
assert.equal(cueStyle({ ...landCue, radio: 'confirmLand' }), 'clarification');
assert.equal(cueStyle(goCue), 'goAround');
for (const bad of [
  { text: line, voiceIndex: 1 },
  { ...landCue, text: 'made up' },
  { ...landCue, runway: '99' },
  { radio: 'toString', id: 'JETBLUE 217' },
  { radio: 'land', id: 'AIRPORT 4' },
  { radio: 'unreviewed', id: 'JETBLUE 217' },
  { radio: 'land', id: 'JETBLUE 991' },
])
  assert.equal(authorizeCue(bad), null);
assert.equal(
  new DataView(wav([Uint8Array.of(1, 2)], 2).buffer).getUint32(24, true),
  24000,
);
assert.equal(
  (await voiceAPI(new Request(origin + '/api/radio/status'), {})).status,
  401,
);
assert.equal(
  (await (await voiceAPI(req('/api/radio/status'), {})).json()).enabled,
  false,
);
const fake = { OPENAI_API_KEY: 'not-a-real-key' };
assert.equal(
  (await (await voiceAPI(req('/api/radio/status'), fake)).json()).enabled,
  true,
);
const original = globalThis.fetch;
try {
  const audioData = new Uint8Array(24);
  audioData.set([26, 69, 223, 163]);
  for (const value of [undefined, 'unknown']) {
    const headers = { origin, 'content-type': 'audio/webm' };
    if (value) headers['X-Short-Final-Scenario'] = value;
    assert.equal(
      (
        await voiceAPI(
          req('/api/radio/transcribe', { body: audioData, headers }),
          fake,
        )
      ).status,
      422,
    );
  }
  const recovery = (body = audioData, from = origin) =>
    voiceAPI(
      req('/api/radio/transcribe', {
        body,
        headers: {
          origin: from,
          'content-type': 'audio/webm',
          'x-radio-retry': 'empty_buffer',
          'X-Short-Final-Scenario': 'sfoPacific',
        },
      }),
      fake,
    );
  assert.equal(
    (await recovery(audioData, 'https://foreign.example')).status,
    403,
  );
  assert.equal((await recovery(new Uint8Array(770000))).status, 413);
  assert.equal((await recovery(new Uint8Array(24))).status, 400);
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(init.body.get('model'), 'gpt-4o-transcribe');
    assert.equal(init.body.get('language'), 'en');
    assert.match(init.body.get('prompt'), /JetBlue/);
    assert.match(init.body.get('prompt'), /San Francisco Tower/);
    assert(!/Porter|\d/.test(init.body.get('prompt')));
    assert.deepEqual(
      new Uint8Array(await init.body.get('file').arrayBuffer()),
      audioData,
    );
    return Response.json({ text: 'JetBlue 217, continue approach.' });
  };
  assert.deepEqual(await (await recovery()).json(), {
    text: 'JetBlue 217, continue approach.',
  });
  const scoped = (roster) =>
    voiceAPI(
      req('/api/radio/transcribe', {
        body: audioData,
        headers: {
          origin,
          'content-type': 'audio/webm',
          'X-Short-Final-Scenario': scenario,
          'X-Short-Final-Roster': roster,
        },
      }),
      fake,
    );
  let uploads = 0;
  globalThis.fetch = async (_, init) => {
    uploads++;
    assert.match(
      init.body.get('prompt'),
      /SINGAPORE 32 \(Singapore thirty two\)/,
    );
    assert.doesNotMatch(init.body.get('prompt'), /JetBlue|United|28R/i);
    return Response.json({ text: 'Singapore thirty three go around' });
  };
  assert.equal(
    (await scoped(encodeRoster(['SINGAPORE 32', 'unknown']))).status,
    422,
  );
  assert.equal((await scoped('bad')).status, 422);
  assert.deepEqual(
    await (await scoped(encodeRoster(['SINGAPORE 32']))).json(),
    { text: 'Singapore thirty three go around' },
  );
  assert.equal(uploads, 1);
  // The hosting worker must forward a delta without waiting on the upstream final.
  const wire = new TextEncoder();
  let upstream;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(init.body.get('stream'), 'true');
    return new Response(
      new ReadableStream({
        start(c) {
          upstream = c;
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };
  const rt = await voiceAPI(
    req('/api/radio/transcribe', {
      body: audioData,
      headers: {
        origin,
        'content-type': 'audio/webm',
        'X-Short-Final-Scenario': scenario,
        accept: 'text/event-stream, application/json',
      },
    }),
    fake,
  );
  const reader = rt.body.getReader(),
    delta = 'data: {"type":"transcript.text.delta","delta":"JetBlue"}\n\n';
  upstream.enqueue(wire.encode(delta));
  assert.equal(new TextDecoder().decode((await reader.read()).value), delta);
  await reader.cancel();
  const speakTest =
    (
      spoken,
      expected = line,
      which = landVoice,
      direction = /Matter-of-fact/,
    ) =>
    async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/chat/completions');
      const q = JSON.parse(init.body);
      assert.equal(q.model, 'gpt-audio-1.5');
      assert.equal(q.store, false);
      assert.deepEqual(q.audio, { voice: which, format: 'wav' });
      assert.equal(q.messages[1].content, expected);
      assert.match(q.messages[0].content, direction);
      assert.match(q.messages[0].content, /narrow range/);
      assert.match(
        q.messages[0].content,
        /No deliberate pause before or after the callsign/,
      );
      const b = wav([Uint8Array.of(1, 2)], 2),
        dv = new DataView(b.buffer);
      dv.setUint32(4, 0xffffffff, true);
      dv.setUint32(40, 0xffffffff, true);
      return Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              audio: {
                transcript: spoken,
                data: Buffer.from(b).toString('base64'),
              },
            },
          },
        ],
      });
    };
  const rb = (cue: unknown = landCue) =>
    voiceAPI(
      req('/api/radio/readback', {
        body: JSON.stringify(cue),
        headers: { origin, 'content-type': 'application/json' },
      }),
      fake,
    );
  globalThis.fetch = speakTest('Runway 28R cleared to land SIA32.');
  const hit = await rb();
  assert.equal(hit.status, 200);
  assert.equal(hit.headers.get('content-type'), 'audio/wav');
  const audio = await hit.arrayBuffer();
  assert.equal(audio.byteLength, 46);
  assert.equal(new DataView(audio).getUint32(40, true), 2);
  const takeoff = authorizeCue(takeoffCue).text;
  globalThis.fetch = speakTest(
    'Two eight left cleared for takeoff, Jet Blue 2634.',
    takeoff,
    authorizeCue(takeoffCue).voice,
  );
  assert.equal((await rb(takeoffCue)).status, 200);
  globalThis.fetch = speakTest(
    'Two eight left cleared for takeoff, Jet Blue 2635.',
    takeoff,
    authorizeCue(takeoffCue).voice,
  );
  assert.equal(
    (await (await rb(takeoffCue)).json()).code,
    'provider_readback_mismatch',
  );
  globalThis.fetch = speakTest(
    'Singapore 32, going around.',
    authorizeCue(goCue).text,
    landVoice,
    /Prompt and level/,
  );
  assert.equal((await rb(goCue)).status, 200);
  const crossCue = { ...landCue, radio: 'cross', rwy: '28L' };
  globalThis.fetch = speakTest(
    'Crossing 28L, Singapore 32.',
    authorizeCue(crossCue).text,
    landVoice,
  );
  assert.equal((await rb(crossCue)).status, 200);
  globalThis.fetch = speakTest(
    'Crossing 28R, Singapore 32.',
    authorizeCue(crossCue).text,
    landVoice,
  );
  assert.equal(
    (await (await rb(crossCue)).json()).code,
    'provider_readback_mismatch',
  );
  assert.equal(
    (await (await rb({ text: line, voiceIndex: 1 })).json()).code,
    'refresh_tower',
  );
  assert.equal(
    (await rb({ ...goCue, text: 'because of your clearance' })).status,
    422,
  );
  const tower = {
    station: 'tower',
    scenario,
    id: 'SINGAPORE 32',
    action: 'land',
    rwy: '28R',
  };
  assert.equal(
    authorizeCue(tower).text,
    'Singapore thirty two, runway two eight right, cleared to land.',
  );
  globalThis.fetch = speakTest(
    'Singapore 32, runway 28R, cleared to land.',
    authorizeCue(tower).text,
    'alloy',
    /tower controller/,
  );
  assert.equal((await rb(tower)).status, 200);
  for (const bad of [
    { ...tower, text: 'improvise' },
    { ...tower, voice: 'any' },
    { ...tower, id: 'SINGAPORE 999' },
    { ...tower, rwy: '28X' },
    { ...tower, action: 'toString' },
    { ...tower, lead: 'JETBLUE 217' },
  ])
    assert.equal((await rb(bad)).status, 422);
  const scope = 'sfoSchedule@1020+60';
  const recorded = session(scope).fresh().schedule;
  const departure = {
    station: 'tower',
    scenario: scope,
    id: recorded.find((row) => row.callsign === 'SAS 936').id,
    action: 'takeoff',
    rwy: '01R',
  };
  const pilot = {
    scenario: scope,
    id: recorded.find((row) => row.callsign === 'UAL 1243').id,
    radio: 'land',
    rwy: '28L',
  };
  for (const bad of [
    { ...departure, scenario: 'sfoPacific' },
    { ...departure, scenario: undefined },
    { ...departure, rwy: '01L' },
    { ...departure, action: 'land' },
    { ...departure, id: 'SAS 999' },
    { ...pilot, rwy: '28R' },
    { ...pilot, radio: 'cross' },
    { ...pilot, scenario: 'sfoPacific' },
    { ...tower, rwy: '28L' },
    { ...tower, scenario: scope },
    { ...tower, action: 'takeoff' },
  ])
    assert.equal((await rb(bad)).status, 422);
  globalThis.fetch = speakTest(
    'Scandinavian 936, runway 01R, cleared for takeoff.',
    authorizeCue(departure).text,
    'alloy',
    /tower controller/,
  );
  assert.equal((await rb(departure)).status, 200);
  const readback = authorizeCue(pilot);
  globalThis.fetch = speakTest(
    'Runway 28L cleared to land United 1243.',
    readback.text,
    readback.voice,
    /./,
  );
  assert.equal((await rb(pilot)).status, 200);
  const norcal = {
    station: 'tower',
    scenario,
    id: 'UNITED 234',
    action: 'handoff',
    rwy: '28L',
  };
  const norcalLine = authorizeCue(norcal).text;
  assert.match(norcalLine, /contact NorCal Departure/);
  globalThis.fetch = speakTest(
    'United 234, contact Nor Cal Departure.',
    norcalLine,
    'alloy',
    /tower controller/,
  );
  assert.equal((await rb(norcal)).status, 200);
  const unscoped = { ...landCue, scenario: undefined };
  assert.equal((await rb(unscoped)).status, 422);
  const windLine = {
    text: 'JetBlue two seventeen, wind two six zero at eight, runway two seven, cleared to land.',
    readbackContext: { callsign: 'JBU 217' },
    voice: 'alloy',
    direction: 'Tower controller.',
  };
  const provider = createOpenAIRadio({
    key: fake.OPENAI_API_KEY,
    player: 'b'.repeat(64),
    env: fake,
    signal: new AbortController().signal,
    usage: new RadioUsage(undefined),
  });
  globalThis.fetch = speakTest(
    'JetBlue 217, wind 260 at 8, runway 27, cleared to land.',
    windLine.text,
    'alloy',
    /controller/,
  );
  assert.equal((await provider.synthesize(windLine)).byteLength, 46);
  globalThis.fetch = speakTest(
    'JetBlue 217, wind 260 at 8, runway 28, cleared to land.',
    windLine.text,
    'alloy',
    /controller/,
  );
  await assert.rejects(provider.synthesize(windLine), {
    code: 'provider_readback_mismatch',
  });

  globalThis.fetch = speakTest('Cleared for takeoff.');
  assert.equal((await (await rb()).json()).code, 'provider_readback_mismatch');
  globalThis.fetch = async () =>
    Response.json({ error: { code: 'invalid_api_key' } }, { status: 401 });
  assert.equal((await (await rb()).json()).code, 'provider_key_rejected');
  let seenProbe = 0;
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/models')) {
      seenProbe++;
      assert.equal(init.headers, undefined);
      assert.equal(init.body, undefined);
      return new Response(null, { status: 401 });
    }
    throw new TypeError('fetch failed');
  };
  assert.equal((await (await rb()).json()).code, 'provider_post_failed');
  assert.equal(seenProbe, 1);
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal((await (await rb()).json()).code, 'provider_host_unreachable');
  globalThis.fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'https://foreign.example' },
    });
  assert.equal(
    (await (await rb()).json()).code,
    'provider_unexpected_redirect',
  );
  const badKey = await voiceAPI(
    req('/api/radio/readback', {
      body: JSON.stringify({ text: line, voiceIndex: 1 }),
      headers: { origin, 'content-type': 'application/json' },
    }),
    { OPENAI_API_KEY: 'OPENAI_API_KEY=bad-value' },
  );
  assert.equal((await badKey.json()).code, 'provider_key_format');
  globalThis.fetch = async () => {
    throw new TypeError('Network blocked by policy');
  };
  assert.equal((await (await rb()).json()).code, 'provider_egress_blocked');
} finally {
  globalThis.fetch = original;
}
const source = await fs.readFile('dist/server/index.js');
const { default: app } = await import(
  'data:text/javascript;base64,' + source.toString('base64')
);
for (const path of ['/', '/radio-check.html']) {
  const page = await app.fetch(req(path), {});
  assert.equal(page.status, 200, path);
  const html = await page.text();
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)];
  assert.ok(scripts.length, path + ' must load a built entry');
  for (const [, script] of scripts) {
    const response = await app.fetch(req(script), {});
    assert.equal(response.status, 200, script);
    assert.match(response.headers.get('Content-Type'), /javascript/);
  }
  for (const [, stylesheet] of html.matchAll(
    /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g,
  )) {
    const response = await app.fetch(req(stylesheet), {});
    assert.equal(response.status, 200, stylesheet);
    assert.match(response.headers.get('Content-Type'), /text\/css/);
  }
}
try {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    const q = JSON.parse(init.body);
    assert.equal(q.messages[1].content, line);
    const audio = wav([Uint8Array.of(1, 2)], 2);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            audio: {
              transcript: 'Runway 28R, cleared to land, SIA32.',
              data: Buffer.from(audio).toString('base64'),
            },
          },
        },
      ],
    });
  };
  const result = await app.fetch(
    req('/api/radio/readback', {
      body: JSON.stringify(landCue),
      headers: { origin, 'content-type': 'application/json' },
    }),
    fake,
  );
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('content-type'), 'audio/wav');
  const tower = {
    station: 'tower',
    scenario,
    id: 'UNITED 234',
    action: 'lineup',
    rwy: '28L',
  };
  globalThis.fetch = async (url, init) => {
    const q = JSON.parse(init.body);
    assert.equal(q.audio.voice, 'alloy');
    assert.equal(
      q.messages[1].content,
      'United two thirty four, runway two eight left, line up and wait.',
    );
    const audio = wav([Uint8Array.of(1, 2)], 2);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            audio: {
              transcript: q.messages[1].content,
              data: Buffer.from(audio).toString('base64'),
            },
          },
        },
      ],
    });
  };
  assert.equal(
    (
      await app.fetch(
        req('/api/radio/readback', {
          body: JSON.stringify(tower),
          headers: { origin, 'content-type': 'application/json' },
        }),
        fake,
      )
    ).status,
    200,
  );
} finally {
  globalThis.fetch = original;
}
console.log(
  'PASS: private radio access, bounded OpenAI mic uploads, exact neural readbacks, packaged game routes.',
);

{
  const tower = session('sfoPacific');
  const shift = tower.fresh();
  const id = 'SINGAPORE 32';
  const request = {
    id,
    scenario: shift.mode,
    dialogue: {
      transmission: 'Singapore 32, are you there?',
      situation: tower.pilotSituation(shift.planes[id]),
      textOnly: true,
    },
  };
  const reply = (body) =>
    voiceAPI(
      req('/api/radio/reply', {
        body: JSON.stringify(body),
        headers: { origin, 'content-type': 'application/json' },
      }),
      fake,
    );
  let modelCalls = 0;
  try {
    globalThis.fetch = async (_url, init) => {
      const input = JSON.parse(init.body);
      modelCalls++;
      assert.equal(input.store, false);
      assert.equal(input.model, 'gpt-4.1-mini');
      assert.equal(input.response_format.type, 'json_schema');
      assert.equal(input.response_format.json_schema.strict, true);
      const context = JSON.parse(input.messages[1].content);
      assert.equal(context.transmission, request.dialogue.transmission);
      assert.equal(context.phase, 'final');
      assert.equal(context.clearance, null);
      return Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                kind: 'question',
                instruction: null,
                answer: 'Affirm.',
                advisories: [],
              }),
            },
          },
        ],
      });
    };
    assert.equal(
      (await reply({ ...request, id: 'SINGAPORE 999' })).status,
      422,
    );
    assert.equal(
      (
        await reply({
          ...request,
          dialogue: { ...request.dialogue, situation: null },
        })
      ).status,
      422,
    );
    assert.equal(modelCalls, 0);
    for (const [transmission, clearance, expected] of [
      [
        'Singapore 32, are you cleared to land runway two eight right?',
        null,
        'Negative',
      ],
      [
        'Are you cleared to land on runway 28R, Singapore thirty two?',
        'land',
        'Affirm',
      ],
      ['Singapore 32, are you cleared to land runway 28L?', 'land', 'Negative'],
      [
        'Singapore 32, confirm cleared for takeoff runway 28R',
        'lineup',
        'Negative',
      ],
      ['Singapore 32, are you cleared for take off?', 'takeoff', 'Affirm'],
      [
        'Singapore 32, are you cleared to land runway 28L or 28R?',
        'land',
        'Say again',
      ],
    ]) {
      const answer = await reply({
        ...request,
        dialogue: {
          textOnly: true,
          transmission,
          situation: { ...request.dialogue.situation, clearance },
        },
      });
      assert.deepEqual(await answer.json(), {
        text: expected + ', Singapore thirty two.',
      });
    }
    assert.equal(modelCalls, 0, 'The simulator knows the current clearance.');
    assert.deepEqual(await (await reply(request)).json(), {
      text: 'Affirm, Singapore thirty two.',
    });
    assert.equal(modelCalls, 1, 'Muted dialogue only generates text.');
  } finally {
    globalThis.fetch = original;
  }
}
