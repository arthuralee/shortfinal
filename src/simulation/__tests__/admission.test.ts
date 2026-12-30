import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAdmissions } from '../ground/admission.ts';

test('admission retries only blocked traffic between due times, preserving source order after snapshot and replacement', () => {
  const admit = createAdmissions();
  const attempts = [];
  const hold = ([id]: import('../types.ts').TrafficSeed) => {
    attempts.push(id);
    return id === 'blocked';
  };
  let queue: import('../types.ts').TrafficSeed[] = [
    ['later', '09', 32],
    ['blocked', '09', 0],
    ['now', '09', 0],
    ['soon', '09', 1],
  ];
  queue = admit(queue, 0, hold);
  assert.deepEqual(attempts, ['blocked', 'now']);
  assert.equal(admit(queue, 0.05, hold), queue);
  assert.deepEqual(attempts, ['blocked', 'now', 'blocked']);
  const copy = structuredClone(queue);
  const release = ([id]: import('../types.ts').TrafficSeed) => {
    attempts.push(id);
    return false;
  };
  queue = admit(queue, 1, release);
  assert.deepEqual(attempts.slice(-2), ['blocked', 'soon']);
  assert.deepEqual(admit(copy, 1, release), queue);
  assert.equal(admit(queue, 31.95, release), queue);
  assert.deepEqual(admit(queue, 32, release), []);
  assert.deepEqual(admit([['new', '27', 1]], 1, release), []);
});
