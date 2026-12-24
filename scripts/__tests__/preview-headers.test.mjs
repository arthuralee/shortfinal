import assert from 'node:assert/strict';
import test from 'node:test';
import { previewHeaders } from '../preview-headers.mjs';

test('local radio forwards the selected scenario and owns player identity', () => {
  const headers = previewHeaders({
    'x-short-final-roster': '%5B%5D',
    'x-short-final-scenario': 'lake@552+1',
    'oai-authenticated-user-id': 'client',
    accept: 'text/event-stream',
    cookie: 'private',
  });
  assert.equal(headers.get('X-Short-Final-Scenario'), 'lake@552+1');
  assert.equal(headers.get('X-Short-Final-Roster'), '%5B%5D');
  assert.equal(headers.get('accept'), 'text/event-stream');
  assert.equal(headers.get('oai-authenticated-user-id'), 'local-preview');
  assert.equal(headers.has('cookie'), false);
  assert.equal(previewHeaders({}).has('X-Short-Final-Scenario'), false);
});
