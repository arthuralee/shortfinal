import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function readSessionArchive(id, env = process.env, send = fetch) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token)
    throw Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN locally.');
  if (id && !/^[a-f0-9]{32}$/.test(id))
    throw Error('Use a session ID from npm run sessions.');
  const base =
    'https://api.cloudflare.com/client/v4/accounts/' +
    encodeURIComponent(account) +
    '/workers/durable_objects/namespaces';
  async function api(path, body) {
    const response = await send(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
    });
    if (!response.ok)
      throw Error('Cloudflare API returned HTTP ' + response.status);
    const { success, result } = await response.json();
    if (!success || !result || result.error)
      throw Error('Cloudflare could not read the session archive.');
    return result;
  }
  const spaces = await api('');
  const space = spaces.find(
    (row) => row.script === 'shortfinal' && row.class === 'PlaySessions',
  );
  if (!space) throw Error('PlaySessions is unavailable in this account.');
  const query = id
    ? { sql: 'SELECT log FROM sessions WHERE id = ?', params: [id] }
    : {
        sql: `SELECT id, datetime(updated/1000, 'unixepoch') AS updated_utc, airport, scenario,
          position, status, seconds, commands, movements, conflicts
          FROM sessions ORDER BY updated DESC LIMIT 50`,
      };
  const result = await api('/' + encodeURIComponent(space.id) + '/query/v2', {
    durable_object_name: 'short-final-playtests',
    jurisdiction: 'none',
    queries: [query],
  });
  const { columns, rows } = result.results[0];
  if (!id)
    return rows.map((row) =>
      Object.fromEntries(columns.map((key, i) => [key, row[i]])),
    );
  if (!rows.length) throw Error('Session not found or expired.');
  return rows[0][0];
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const id = process.argv[2];
  const result = await readSessionArchive(id);
  if (!id) console.table(result);
  else {
    const file = join(mkdtempSync(join(tmpdir(), 'short-final-')), id + '.txt');
    writeFileSync(file, result, { mode: 0o600 });
    console.log(file);
  }
}
