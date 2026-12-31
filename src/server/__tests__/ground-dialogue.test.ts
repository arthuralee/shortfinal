import assert from 'node:assert/strict';
import test from 'node:test';
import { voiceAPI } from '../voice.ts';

const origin = 'https://test.shortfinal.example';
const id = 'UNITED 234';
const situation = {
  phase: 'taxi',
  clearance: null,
  altitudeAgl: 0,
  speedKnots: 6,
  onRunway: null,
  holdingShort: null,
  nextExit: null,
  exitTaxiway: null,
  destination: 'CTS',
  distanceFinalNm: null,
};
const clarification = { text: 'Say again, United two thirty four.' };

function reply(transmission: string, station: unknown = 'ground') {
  return voiceAPI(
    new Request(origin + '/api/radio/reply', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        scenario: 'sfoPacific',
        dialogue: {
          transmission,
          situation: { ...situation, station },
          textOnly: true,
        },
      }),
    }),
    { OPENAI_API_KEY: 'not-a-real-key' },
    'demo-private-user',
  );
}

function modelReply(content: unknown) {
  return Response.json({
    choices: [
      { finish_reason: 'stop', message: { content: JSON.stringify(content) } },
    ],
  });
}

test('Ground sends proposals with complete routes and restrictions', async (t) => {
  const transmission =
    'United 234, take Alpha then Alpha one to runway two eight left, hold short of runway one right and contact Tower on one one eight point seven.';
  const instruction =
    'taxi to runway 28L via A A1, hold short runway 01R, contact Tower 118.7';
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    const input = JSON.parse(init.body);
    assert.equal(input.model, 'gpt-4.1-mini');
    assert.ok(!input.audio);
    assert.deepEqual(
      input.response_format.json_schema.schema.properties.kind.enum,
      ['command', 'clarify'],
    );
    assert.match(input.messages[0].content, /A A1 B/);
    assert.match(input.messages[0].content, /28R via F C/);
    assert.match(input.messages[0].content, /runway 28L at F2 via F/);
    assert.match(input.messages[0].content, /hold short runway 12/);
    assert.match(input.messages[0].content, /contact Tower 118\.7/);
    const context = JSON.parse(input.messages[1].content);
    assert.equal(context.station, 'ground');
    assert.equal(context.transmission, transmission);
    return modelReply({
      kind: 'command',
      instruction,
      answer: null,
      advisories: [],
    });
  });
  assert.deepEqual(await (await reply(transmission)).json(), { instruction });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Ground returns advisory quotes alongside the complete instruction', async (t) => {
  const advisories = [
    'Caution, service lights  reflecting from Bravo',
    'operations crews report amber marker boards near the ramp',
  ];
  const transmission =
    `United 234, ${advisories[0]}, take Alpha to runway two eight left, ` +
    `${advisories[1]}, hold short of runway one right.`;
  const instruction = 'taxi to runway 28L via A, hold short runway 01R';
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const input = JSON.parse(init.body);
    const schema = input.response_format.json_schema.schema;
    assert.deepEqual(schema.properties.advisories, {
      type: 'array',
      items: { type: 'string' },
    });
    assert.ok(schema.required.includes('advisories'));
    assert.match(input.messages[0].content, /exact contiguous spans?/);
    assert.match(
      input.messages[0].content,
      /caution glare from the ramp lights/,
    );
    return modelReply({
      kind: 'command',
      instruction,
      answer: null,
      advisories,
    });
  });
  assert.deepEqual(await (await reply(transmission)).json(), {
    instruction,
    advisories,
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test('Ground clarifies provider questions and uncertain commands', async (t) => {
  const outputs = [
    { kind: 'question', instruction: null, answer: 'Affirm', advisories: [] },
    { kind: 'clarify', instruction: null, answer: null, advisories: [] },
    {
      kind: 'command',
      instruction: 'taxi to parking',
      answer: 'Affirm',
      advisories: [],
    },
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    modelReply(outputs.shift()),
  );
  for (const transmission of [
    'United 234, are you there?',
    'United 234, go via Alpha or Bravo',
    'United 234, can you taxi to parking?',
  ])
    assert.deepEqual(await (await reply(transmission)).json(), clarification);
  assert.equal(fetch.mock.callCount(), 3);
});

test('Ground clarifies clearance queries without consulting the model', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    modelReply(null),
  );
  assert.deepEqual(
    await (await reply('United 234, are you cleared for takeoff?')).json(),
    clarification,
  );
  for (const invalidStation of ['tower', 'apron', null]) {
    const response = await reply(
      'United 234, taxi to runway 28L',
      invalidStation,
    );
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { code: 'invalid_dialogue' });
  }
  assert.equal(fetch.mock.callCount(), 0);
});
