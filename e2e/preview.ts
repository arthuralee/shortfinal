import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
async function waitForPreview(server: ReturnType<typeof spawn>) {
  assert(server.stdout);
  const output = createInterface({ input: server.stdout });
  const timeout = setTimeout(() => output.close(), 60_000);
  try {
    for await (const line of output) {
      const ready =
        /^Short Final preview listening at (http:\/\/127\.0\.0\.1:\d+)$/.exec(
          line,
        );
      if (ready) return ready[1];
    }
    throw new Error(
      'The test server exited or exceeded the 60 second build timeout.',
    );
  } finally {
    clearTimeout(timeout);
    output.close();
    server.stdout.resume();
  }
}

export async function launchPreview(
  cwd: string,
  { liveRadio = false, prebuilt = false } = {},
) {
  const env = { ...process.env };
  if (liveRadio && !env.OPENAI_API_KEY?.trim())
    throw new Error(
      'Set OPENAI_API_KEY in the environment for the live radio test.',
    );
  if (!liveRadio) delete env.OPENAI_API_KEY;
  const args = ['scripts/dev.mjs', '--port', '0'];
  if (prebuilt) args.push('--prebuilt');
  const server = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  async function close() {
    server.kill();
    await exited;
  }
  try {
    return { url: await waitForPreview(server), close };
  } catch (error) {
    await close();
    throw error;
  }
}
