import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelPcm, score, reviewedClips } from '../atc-asr.mjs';
import { clips, recordingSha256 } from '../data/ksfo-asr.mjs';

function example(id, terms, status = 'provisional') {
  return { id, terms, status, channel: 'tower' };
}

test('extracts one channel at the exact millisecond offsets', () => {
  const stereo = Buffer.alloc(3 * 16 * 4);
  for (let i = 0; i < 48; i++) {
    stereo.writeInt16LE(i, i * 4);
    stereo.writeInt16LE(-i, i * 4 + 2);
  }
  for (const channel of ['ground', 'tower']) {
    const samples = channelPcm(stereo, { channel, startMs: 1, endMs: 2 });
    const sign = channel === 'ground' ? 1 : -1;
    assert.equal(samples.length, 32);
    assert.equal(samples.readInt16LE(0), sign * 16);
    assert.equal(samples.readInt16LE(30), sign * 31);
  }
  assert.throws(() =>
    channelPcm(stereo, { channel: 'both', startMs: 0, endMs: 3 }),
  );
  assert.throws(() =>
    channelPcm(stereo, { channel: 'tower', startMs: 0, endMs: 4 }),
  );
});

test('numeral formats and spelling variations preserve the expected ATC slots', () => {
  const references = [
    example('a', {
      callsign: 'United 1094',
      runway: '1 right',
      action: 'line up and wait',
    }),
    example('b', { frequency: '135.1', route: 'foxtrot alpha 1' }),
    example('c', {
      callsign: 'American 2933',
      runway: '28 left',
      action: 'cleared for takeoff',
    }),
  ];
  const predictions = new Map([
    ['a', 'United ten niner four, runway 01R, line-up and wait.'],
    ['b', 'Fox Trot Alfa one, one three five point one.'],
    ['c', 'American twenty-nine thirty-three, 28L, cleared for take-off.'],
  ]);
  const result = score(references, predictions);
  assert.deepEqual(result.provisional.overall, { hits: 8, total: 8 });
  assert.equal(result.provisional.complete, 3);
  assert.equal(result.verified, null);
});

test('wrong sides, longer numbers and reordered routes fail even when most words match', () => {
  const references = [
    example('a', {
      callsign: 'United 109',
      runway: '28 left',
      action: 'hold short',
    }),
    example(
      'b',
      { route: 'alpha hotel bravo', frequency: '135.1' },
      'verified',
    ),
  ];
  const predictions = new Map([
    ['a', 'United 10-94 hold short runway 28 right'],
    ['b', 'Alpha Bravo Hotel, departure 135.15.'],
  ]);
  const { verified, provisional } = score(references, predictions);
  assert.deepEqual(verified.channels.tower, { hits: 0, total: 2 });
  assert.deepEqual(provisional.overall, { hits: 1, total: 3 });
  assert.deepEqual(provisional.misses, [
    { id: 'a', missed: ['callsign', 'runway'] },
  ]);
  assert.equal(provisional.complete, 0);
});

test('missing files invalidate the run, empty recognizer output counts as misses', () => {
  const references = [example('a', { action: 'hold short' })];
  assert.throws(() => score(references, new Map()), /Missing prediction/);
  const { provisional } = score(references, new Map([['a', '']]));
  assert.deepEqual(provisional.categories.action, { hits: 0, total: 1 });
});

test('reference windows have unique IDs, real channels and short labelled terms', () => {
  assert.equal(new Set(clips.map((c) => c.id)).size, clips.length);
  assert.deepEqual(
    new Set(clips.map((c) => c.channel)),
    new Set(['ground', 'tower']),
  );
  for (const { startMs, endMs, terms, status } of clips) {
    assert.ok(startMs >= 0 && startMs < endMs && endMs <= 1920000);
    assert.ok(['verified', 'provisional'].includes(status));
    assert.ok(Object.values(terms).length);
    for (const term of Object.values(terms)) assert.ok(term.trim().length);
  }
});

test('imported reviews only promote complete confirmations for matching source clips', () => {
  const review = { recordingSha256, clips: structuredClone(clips) };
  review.clips[0].review = { terms: { route: 'correct' } };
  review.clips[1].review = { terms: { route: 'correct' } };
  review.clips[2].review = { terms: { route: 'unclear' } };
  review.clips[3].review = { terms: { squawk: 'incorrect' } };
  const { references, excluded } = reviewedClips(review);
  assert.equal(references[0].status, 'verified');
  assert.equal(references[1].status, 'provisional');
  assert.deepEqual(excluded, [clips[2].id, clips[3].id]);
  assert.equal(clips[0].status, 'provisional');
  assert.throws(() => reviewedClips({ ...review, recordingSha256: 'unknown' }));
  review.clips[0].terms.route = 'other';
  assert.throws(() => reviewedClips(review));
});
