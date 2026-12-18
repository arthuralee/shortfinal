// Generate into a fresh scratch tree. Never write to production assets.
import {cpSync,mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const dir=import.meta.dirname;
const root=resolve(dir,'../..');
const scratch=mkdtempSync(resolve(root,'node_modules/.fleet-v51-'));
cpSync(resolve(root,'src/game/data/sfo-busy-hour.json'),resolve(scratch,'src/game/data/sfo-busy-hour.json'));
mkdirSync(resolve(scratch,'public/models/fleet'),{recursive:true});
process.chdir(scratch);
await import('./fleet/build.mjs');
await import('./fleet/stage.mjs');
const read=p=>JSON.parse(readFileSync(p));
console.log('Staging at',resolve('review/staging'));
assert.deepEqual(read('review/staging/sha256.json'),read(resolve(dir,'sha256.json')));
console.log('PASS 36 aircraft and 76-flight manifest rebuilt byte for byte');
