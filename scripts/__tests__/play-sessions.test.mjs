import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSessionArchive } from '../play-sessions.mjs';

const env = {
  CLOUDFLARE_ACCOUNT_ID: 'local',
  CLOUDFLARE_API_TOKEN: 'test-only',
};
const first = '1'.repeat(32);
const second = 'a'.repeat(32);
const text = 'Short Final · local\n\nController transcript\n';
const base =
  'https://api.cloudflare.com/client/v4/accounts/local/r2/buckets/shortfinal-play-sessions/objects';

function row(id, day) {
  return {
    key: 'sessions/' + id + '.txt',
    last_modified: '2027-01-0' + day + 'T10:00:00Z',
    custom_metadata: {
      airport: 'TEST',
      scenario: 'practice',
      position: 'ground',
      status: 'ended',
      seconds: '26',
      commands: '3',
      movements: '2',
      conflicts: '1',
      private: 'omitted',
    },
  };
}

test('metadata listing follows cursors, sorts by last save, and requests no logs', async () => {
  let pages = 0;
  const send = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-only');
    assert.equal(options.redirect, 'error');
    const { searchParams: query } = new URL(url);
    assert.equal(url.split('?')[0], base);
    assert.equal(query.get('prefix'), 'sessions/');
    pages++;
    if (pages === 1)
      return Response.json({
        success: true,
        result: [row(first, 1)],
        result_info: { is_truncated: true, cursor: 'next+page' },
      });
    assert.equal(query.get('cursor'), 'next+page');
    return Response.json({
      success: true,
      result: [row(second, 2), row('bad-key', 3)],
      result_info: { is_truncated: false },
    });
  };
  const list = await readSessionArchive(undefined, env, send);
  assert.deepEqual(
    list.map((x) => x.id),
    [second, first],
  );
  assert.equal(pages, 2);
  assert.deepEqual(list[0], {
    id: second,
    updated_utc: '2027-01-02T10:00:00Z',
    airport: 'TEST',
    scenario: 'practice',
    position: 'ground',
    status: 'ended',
    seconds: 26,
    commands: 3,
    movements: 2,
    conflicts: 1,
  });
});

test('direct reads preserve the text and latest fetches just one object after listing', async () => {
  let downloads = 0,
    listings = 0;
  const send = async (url) => {
    if (url.startsWith(base + '?')) {
      listings++;
      return Response.json({
        success: true,
        result: [row(first, 1), row(second, 3)],
      });
    }
    assert.equal(url, base + '/sessions%2F' + second + '.txt');
    downloads++;
    return new Response(text);
  };
  assert.equal(await readSessionArchive(second, env, send), text);
  assert.equal(listings, 0);
  assert.equal(await readSessionArchive('latest', env, send), text);
  assert.equal(listings, 1);
  assert.equal(downloads, 2);
  await assert.rejects(readSessionArchive('../bad', env, send), /session ID/);
  await assert.rejects(
    readSessionArchive(
      second,
      env,
      async () => new Response('', { status: 404 }),
    ),
    /not found/,
  );
  await assert.rejects(
    readSessionArchive('latest', env, async () =>
      Response.json({ success: true, result: [] }),
    ),
    /No shared sessions/,
  );
});
