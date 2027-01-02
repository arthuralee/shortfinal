import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSessionArchive } from '../play-sessions.mjs';

test('archive review lists metadata only and retrieves one exact private log by ID', async () => {
  const env = {
    CLOUDFLARE_ACCOUNT_ID: 'local',
    CLOUDFLARE_API_TOKEN: 'test-only',
  };
  const id = 'a'.repeat(32);
  const text = 'Short Final · local\n\nController transcript\n';
  const send = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-only');
    assert.equal(new URL(url).origin, 'https://api.cloudflare.com');
    if (options.method === 'GET') {
      return Response.json({
        success: true,
        result: [
          { script: 'other', class: 'PlaySessions', id: 'wrong' },
          { script: 'shortfinal', class: 'PlaySessions', id: 'right' },
        ],
      });
    }
    assert.ok(url.endsWith('/right/query/v2'));
    const data = JSON.parse(options.body);
    assert.equal(data.durable_object_name, 'short-final-playtests');
    const [{ sql, params }] = data.queries;
    if (params) {
      assert.deepEqual(params, [id]);
      assert.match(sql, /WHERE id = \?/);
    } else assert.doesNotMatch(sql, /\blog\b|\*/);
    return Response.json({
      success: true,
      result: {
        results: [
          params
            ? { columns: ['log'], rows: [[text]] }
            : { columns: ['id', 'status'], rows: [[id, 'paused']] },
        ],
      },
    });
  };
  assert.deepEqual(await readSessionArchive(undefined, env, send), [
    { id, status: 'paused' },
  ]);
  assert.equal(await readSessionArchive(id, env, send), text);
  await assert.rejects(readSessionArchive('../bad', env, send), /session ID/);
});
