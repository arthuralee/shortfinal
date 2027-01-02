import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  playSessionBucket,
  playSessionKey,
  playSessionPrefix,
} from '../src/session/play-snapshot.ts';

const validId = /^[a-f0-9]{32}$/;

function summary({ key, last_modified, custom_metadata: metadata = {} }) {
  const id = key.slice(playSessionPrefix.length, -4);
  if (!validId.test(id) || key !== playSessionKey(id)) return;
  const {
    airport,
    scenario,
    position,
    status,
    seconds,
    commands,
    movements,
    conflicts,
  } = metadata;
  return {
    id,
    updated_utc: last_modified,
    airport,
    scenario,
    position,
    status,
    seconds: Number(seconds),
    commands: Number(commands),
    movements: Number(movements),
    conflicts: Number(conflicts),
  };
}

export async function readSessionArchive(id, env = process.env, send = fetch) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_API_TOKEN;
  if (!account || !token)
    throw Error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN locally.');
  if (id && id !== 'latest' && !validId.test(id))
    throw Error('Use a session ID from npm run sessions.');
  const base =
    'https://api.cloudflare.com/client/v4/accounts/' +
    encodeURIComponent(account) +
    '/r2/buckets/' +
    playSessionBucket +
    '/objects';
  async function api(suffix) {
    const response = await send(base + suffix, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
    });
    if (response.status === 404) throw Error('Session or bucket not found.');
    if (!response.ok)
      throw Error('Cloudflare API returned HTTP ' + response.status);
    return response;
  }
  if (!id || id === 'latest') {
    const sessions = [];
    const query = new URLSearchParams({
      prefix: playSessionPrefix,
      per_page: '1000',
    });
    // Object keys are opaque IDs. R2 orders by key, not by last save.
    for (;;) {
      const {
        success,
        result,
        result_info: info,
      } = await (await api('?' + query)).json();
      if (!success || !Array.isArray(result))
        throw Error('Unable to list R2 sessions.');
      for (const item of result) {
        const row = summary(item);
        if (row) sessions.push(row);
      }
      if (!info?.is_truncated) break;
      if (!info.cursor || info.cursor === query.get('cursor'))
        throw Error('Missing R2 pagination cursor.');
      query.set('cursor', info.cursor);
    }
    sessions.sort(
      (a, b) => Date.parse(b.updated_utc) - Date.parse(a.updated_utc),
    );
    if (!id) return sessions.slice(0, 50);
    if (!sessions.length) throw Error('No shared sessions yet.');
    id = sessions[0].id;
  }
  const response = await api('/' + encodeURIComponent(playSessionKey(id)));
  return response.text();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { analyze: { type: 'boolean' } },
  });
  if (positionals.length > 1) throw Error('Expected one session ID or latest.');
  const id = positionals[0] ?? (values.analyze ? 'latest' : undefined);
  const result = await readSessionArchive(id);
  if (!id) console.table(result);
  else if (values.analyze) {
    const { analyze, parseLog } = await import('./play-log.mjs');
    const log = parseLog(result);
    console.log(
      JSON.stringify(
        {
          session: log.header[0],
          playbackMs: log.radio?.keyUpToPlaybackMs,
          findings: analyze(log),
        },
        null,
        2,
      ),
    );
  } else {
    const file = join(mkdtempSync(join(tmpdir(), 'short-final-')), id + '.txt');
    writeFileSync(file, result, { mode: 0o600 });
    console.log(file);
  }
}
