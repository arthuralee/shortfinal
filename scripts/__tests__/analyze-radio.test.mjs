import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRadio } from '../analyze-radio.mjs';

test('receiver activity stays independent across buffer and minute boundaries', async () => {
  const pcm = Buffer.alloc(3010 * 320 * 4);
  for (let frame = 0; frame < 3010; frame++) {
    for (let i = frame * 1280; i < (frame + 1) * 1280; i += 4) {
      if (frame < 8 || (frame >= 13 && frame < 21) || frame === 45)
        pcm.writeInt16LE(-1024, i);
      if (frame >= 2995) pcm.writeInt16LE(1024, i + 2);
    }
  }
  const {
    channels: [left, right],
  } = await measureRadio([pcm.subarray(0, 3), pcm.subarray(3)], 2);
  assert.deepEqual(left.burstsMs, [{ start: 0, end: 420 }]);
  assert.deepEqual(left.activeSecondsPerMinute, [0.34, 0]);
  assert.deepEqual(right.burstsMs, [{ start: 59900, end: 60200 }]);
  assert.deepEqual(right.activeSecondsPerMinute, [0.1, 0.2]);
  assert.equal(right.gapMs, null);
});

test('mono gaps exclude leading and trailing quiet time', async () => {
  const signal = Buffer.alloc(10 * 640, 20),
    quiet = Buffer.alloc(6 * 640);
  const result = await measureRadio([quiet, signal, quiet, signal, quiet], 1);
  assert.equal(result.channels[0].gapMs.p50, 120);
  assert.equal(result.channels[0].durationMs.p50, 200);
  const silent = await measureRadio([quiet], 1);
  assert.equal(silent.channels[0].durationMs, null);
  assert.equal(silent.channels[0].activePercent, 0);
});
