import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const version = readFileSync('.node-version', 'utf8').trim();
if (process.versions.node !== version) {
  console.error(
    `Use Node ${version} from .node-version (running ${process.version}).`,
  );
  process.exit(1);
}

// Run the same browser and offline radio fixtures regardless of local overrides.
const env = { ...process.env, CI: 'true' };
delete env.CHROMIUM_PATH;
delete env.OPENAI_API_KEY;
for (const key of Object.keys(env)) {
  if (key.startsWith('RADIO_')) delete env[key];
}

for (const args of [
  ['ci', '--prefer-offline', '--no-audit'],
  ['run', 'verify'],
]) {
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
    env,
    stdio: 'inherit',
  });
}
