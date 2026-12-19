import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, devices } from 'playwright';
import { wav } from '../src/server/voice.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const smoke = process.argv.includes('--smoke');
const liveRadio = process.argv.includes('--live-radio');

async function waitForServer(server) {
  const output = createInterface({ input: server.stdout });
  const timeout = setTimeout(() => output.close(), 20_000);
  try {
    for await (const line of output) {
      const ready = line.match(
        /^Short Final preview listening at (http:\/\/127\.0\.0\.1:\d+)$/,
      );
      if (ready) return ready[1];
    }
    throw new Error('The Short Final test server did not start.');
  } finally {
    clearTimeout(timeout);
    output.close();
    server.stdout.resume();
  }
}

const strip = (page, callsign) =>
  page.locator('#strips .strip').filter({ hasText: callsign });
const namedButton = (page, name) =>
  page.getByRole('button', { name, exact: true });
const practiceArrivalCheckIn =
  /Tower, Singapore thirty two, visual for two eight right\./;

async function openGame(browser, url, options, testClock = false) {
  const page = await browser.newPage(options);
  if (testClock) await page.clock.install();
  const errors = [];
  const resources: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (response.ok()) resources.push(path);
    if (response.status() >= 400 && path !== '/favicon.ico')
      errors.push(response.status() + ' ' + path);
  });
  page.setDefaultTimeout(45_000);
  await page.goto(url);
  return { page, errors, resources };
}

async function practice(
  browser,
  url,
  options,
  { mobile = false, checkPause = false } = {},
) {
  const { page, errors } = await openGame(browser, url, options);
  try {
    await page.locator('[data-mission="sfoPacific"]').click();
    const departure = strip(page, 'UAL234');
    if (checkPause)
      await departure
        .getByText('GATE', { exact: true })
        .waitFor({ state: 'attached' });
    await page.locator('#start').click();
    assert.equal(await page.locator('#selectedlabel').textContent(), '');
    if (checkPause) {
      await departure.click();
      await page.getByText('With Ground', { exact: true }).waitFor();
    }
    const arrival = strip(page, 'SIA32');
    const clearance = namedButton(page, 'Clear to land');
    if (mobile) {
      await arrival.tap();
      await clearance.tap();
    } else {
      await arrival.click();
      await clearance.click();
    }
    await arrival.getByText('LAND', { exact: true }).waitFor();
    if (checkPause) {
      const logToggle = page.locator('#log-toggle');
      const logPanel = page.locator('.radio #communications');
      await logPanel.waitFor({ state: 'hidden' });
      await logToggle.click();
      await logPanel.waitFor();
      assert.equal(await logToggle.getAttribute('aria-expanded'), 'true');
      await logPanel
        .getByText(/OpenAI radio unavailable \(missing_key\)/)
        .waitFor();
      assert.match(await page.locator('#log').innerText(), /cleared to land/i);
      await logToggle.press('Space');
      assert.equal(await logToggle.getAttribute('aria-expanded'), 'false');
      await logPanel.waitFor({ state: 'hidden' });
      await page.locator('#pause').click();
      await page.locator('#paused-banner').waitFor();
      const clock = await page.locator('#viewclock').innerText();
      await delay(1100);
      assert.equal(await page.locator('#viewclock').innerText(), clock);
      await page.locator('#resume').click();
      await page.waitForFunction(
        (time) => document.querySelector('#viewclock').textContent !== time,
        clock,
      );
      await page.locator('#help').click();
      await page.locator('#guide[open]').waitFor();
      await page.locator('#guide .close').click();
      await page.locator('#paused-banner').waitFor({ state: 'hidden' });
      await departure.getByText('PUSH', { exact: true }).waitFor();
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function clickRadio(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  let startTower: () => void, startPilot: () => void;
  const tower = new Promise<void>((resolve) => (startTower = resolve));
  const pilot = new Promise<void>((resolve) => (startPilot = resolve));
  const samples = new Int16Array(48_000);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.round(4000 * Math.sin((2 * Math.PI * 440 * i) / 24_000));
  const pcm = new Uint8Array(samples.buffer);
  const body = Buffer.from(wav([pcm], pcm.byteLength));
  await page.route('**/api/radio/status', (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route('**/api/radio/readback', async (route) => {
    const cue = route.request().postDataJSON();
    if (cue.station === 'tower') await tower;
    else if (cue.radio === 'land') await pilot;
    await route.fulfill({ contentType: 'audio/wav', body });
  });
  try {
    await page.goto(url);
    await page.locator('[data-mission="sfoPacific"]').click();
    await page.locator('#start').click();
    await page.locator('#log-toggle').click();
    const caption = page.locator('#caption');
    const log = page.locator('#log');
    await log.getByText(practiceArrivalCheckIn).waitFor();
    await caption.waitFor({ state: 'hidden' });

    const arrival = strip(page, 'SIA32');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    await arrival.getByText('LAND', { exact: true }).waitFor();
    assert.equal(await caption.isVisible(), false);
    assert.equal(await log.getByText(/cleared to land/i).count(), 0);

    startTower();
    await caption
      .filter({ hasText: 'TOWER' })
      .getByText(/cleared to land/i)
      .waitFor();
    assert.equal(
      await log
        .locator('.tx')
        .getByText(/cleared to land/i)
        .count(),
      1,
    );
    assert.equal(await log.locator('.clearance').count(), 0);
    await caption.waitFor({ state: 'hidden' });
    assert.equal(await log.locator('.clearance').count(), 0);

    startPilot();
    await caption
      .filter({ hasText: 'SINGAPORE 32' })
      .getByText(/cleared to land/i)
      .waitFor();
    assert.equal(
      await log
        .locator('.clearance')
        .getByText(/cleared to land/i)
        .count(),
      1,
    );
    await page.locator('#audio').click();
    await caption.waitFor({ state: 'hidden', timeout: 500 });
    console.log(
      'PASS click radio captions and log follow tower and pilot playback.',
    );
  } finally {
    startTower();
    startPilot();
    await page.close();
  }
}

async function sfo(browser, url) {
  const { page, errors, resources } = await openGame(
    browser,
    url,
    { viewport: { width: 1100, height: 720 } },
    true,
  );
  try {
    const options = page.locator('[data-mission]');
    assert.deepEqual(await options.allTextContents(), [
      'SFO · Evening Bank',
      'Practice',
    ]);
    assert.deepEqual(
      await page.locator('[data-mission][aria-pressed=true]').allTextContents(),
      ['SFO · Evening Bank'],
    );
    const tower = page.locator('#cab3d.ready');
    await tower.waitFor({ timeout: 30_000 });
    await page.locator('#start').click();
    await page.getByText('SEP 30 · PDT', { exact: true }).waitFor();
    await page
      .locator('#runwayread')
      .filter({ hasText: '01 / 28 CLEAR' })
      .waitFor();
    const bearing = await page.locator('#bearing').innerText();
    await page.mouse.move(340, 190);
    await page.mouse.down();
    await page.mouse.move(420, 195, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await page.locator('#bearing').innerText(), bearing);
    await page.keyboard.press('r');
    assert.equal(await page.locator('#bearing').innerText(), bearing);
    // Run the normal simulation frames through the first check-in without
    // tying progress to software WebGL throughput on the test machine.
    const canvases = page.locator('#cab, #cab3d, #radar');
    await canvases.evaluateAll((elements) =>
      elements.forEach((element) => element.setAttribute('hidden', '')),
    );
    try {
      await page.clock.runFor(16_000);
    } finally {
      await canvases.evaluateAll((elements) =>
        elements.forEach((element) => element.removeAttribute('hidden')),
      );
    }
    await tower.waitFor({ timeout: 30_000 });
    const arrival = strip(page, 'UAL1243');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    await arrival.getByText('LAND', { exact: true }).waitFor();
    await namedButton(page, 'Inspect 3D').click();
    await page.locator('#inspect-webgl.ready').waitFor({ timeout: 30_000 });
    await page.locator('#inspect-right').click();
    await page.locator('#inspect-close').click();
    await page.locator('#paused-banner').waitFor({ state: 'hidden' });
    for (const [folder, count] of [
      ['equipment', 23],
      ['liveries', 35],
    ] as const) {
      const requests = resources.filter((path) =>
        path.startsWith('/models/' + folder + '/'),
      );
      assert.equal(requests.length, count);
      assert.equal(new Set(requests).size, count);
    }
    assert.ok(
      resources.some((path) => path.endsWith('.webp')),
      'Terrain textures must load.',
    );
    assert.ok(
      await tower.evaluate(
        (canvas) =>
          canvas.width > 0 &&
          canvas.height > 0 &&
          Boolean(canvas.getContext('webgl2')),
      ),
    );
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function workbench(browser, url) {
  const { page, errors } = await openGame(browser, url + '/debug/', {
    viewport: { width: 1280, height: 800 },
  });
  try {
    assert.equal(
      await page.locator('#plan-canvas').getAttribute('aria-label'),
      'SFO airport plan',
    );
    assert.equal(await page.locator('#plan-sources a').count(), 6);
    await page.locator('#plan-aerial').click();
    assert.equal(
      await page.locator('#plan-aerial').getAttribute('aria-pressed'),
      'false',
    );
    await page.locator('#tab-scenarios').click();
    await page.locator('#scenario-mode').selectOption('sfoPacific');
    assert.equal(await page.locator('#scenario-flights tr').count(), 4);
    assert.match(
      await page.locator('#scenario-period').textContent(),
      /SFO local/,
    );
    await page.goto(
      url + '/debug/?tab=aircraft&aircraft=b738-scimitar&view=fallback',
    );
    await page.locator('#fallback-view').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('#aircraft-title').textContent(),
      'B738 · Unpainted',
    );
    assert.equal(await page.locator('#show-atlas').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function radio(browser, url) {
  const { page, errors } = await openGame(browser, url, {
    viewport: { width: 1280, height: 800 },
  });
  const uploads = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/radio/transcribe')
      uploads.push(request);
  });
  try {
    await page.locator('[data-mission="sfoPacific"]').click();
    await page.locator('#start').click();
    await page.locator('#log-toggle').click();
    await page
      .locator('#log')
      .getByText(practiceArrivalCheckIn)
      .waitFor({ timeout: 15_000 });
    await page.locator('#ptt').click();
    await page.getByText('Hold to transmit', { exact: true }).waitFor();

    await page.keyboard.down('Space');
    await page.getByText('Transmitting', { exact: true }).waitFor();
    // The virtual input begins with 1.6 seconds of silence and plays a four-second call.
    await delay(5950);
    assert.equal(uploads.length, 0, 'Push-to-talk must upload on release.');
    await page.keyboard.up('Space');

    await strip(page, 'SIA32').getByText('LAND', { exact: true }).waitFor();
    assert.equal(uploads.length, 1);
    const transcription = await uploads[0].response();
    assert.equal(transcription?.status(), 200);
    assert.match(transcription.headers()['content-type'], /text\/event-stream/);
    const timing = page
      .locator('#radio-timing')
      .filter({ hasText: /^Last readback / });
    await timing.waitFor({ state: 'attached', timeout: 25_000 });
    const log = await page.locator('#log').innerText();
    assert.match(log, /YOU.+Singapore/i);
    assert.match(log, /SINGAPORE 32.+cleared to land/i);
    await page.locator('#pause').click();
    await page
      .locator('#ptt')
      .getByText('Enable mic', { exact: true })
      .waitFor({ state: 'attached' });
    console.log(
      'PASS live arrival check-in, push-to-talk, transcription, SFO clearance, readback playback, and mic disarm.',
    );
    console.log(await timing.textContent());
  } catch (error) {
    console.error({
      requests: errors,
      mic: await page
        .locator('#ptt')
        .textContent({ timeout: 1000 })
        .catch(() => ''),
      log: await page
        .locator('#communications')
        .textContent({ timeout: 1000 })
        .catch(() => ''),
    });
    throw error;
  } finally {
    await page.close();
  }
}

async function main() {
  const env = { ...process.env };
  if (liveRadio && !env.OPENAI_API_KEY?.trim())
    throw new Error(
      'Set OPENAI_API_KEY in the environment for the live radio test.',
    );
  if (!liveRadio) delete env.OPENAI_API_KEY;

  const server = spawn(process.execPath, ['scripts/dev.mjs', '--port', '0'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  let browser;
  let tempDir;
  try {
    const url = await waitForServer(server);
    const args = smoke
      ? ['--disable-webgl']
      : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    if (liveRadio) {
      tempDir = await mkdtemp(join(root, 'node_modules/.shortfinal-radio-'));
      const audio = join(tempDir, 'test-mic.wav');
      await promisify(execFile)('ffmpeg', [
        '-v',
        'error',
        '-nostdin',
        '-i',
        join(root, 'public/radio-check.webm'),
        '-af',
        'adelay=1600,apad=pad_dur=3',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-c:a',
        'pcm_s16le',
        audio,
      ]);
      args.push(
        '--disable-webgl',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--use-file-for-fake-audio-capture=' + audio,
      );
    }
    browser = await chromium.launch({
      executablePath: env.CHROMIUM_PATH || undefined,
      args,
    });
    if (liveRadio) {
      await radio(browser, url);
    } else if (smoke) {
      await practice(
        browser,
        url,
        { viewport: { width: 1440, height: 900 } },
        { checkPause: true },
      );
      console.log(
        'PASS browser smoke: SFO Practice gate and pushback, landing clearance, radio log, pause/resume, and quick reference.',
      );
      await clickRadio(browser, url);
    } else {
      for (const [width, height] of [
        [1280, 720],
        [1440, 900],
        [1920, 1080],
      ]) {
        await practice(
          browser,
          url,
          { viewport: { width, height } },
          { checkPause: width === 1440 },
        );
        console.log(
          'PASS Practice pointer clearance at ' + width + '×' + height + '.',
        );
      }
      await practice(browser, url, devices['iPhone 13'], { mobile: true });
      console.log('PASS Practice touch clearance.');
      await sfo(browser, url);
      console.log(
        'PASS SFO default picker, 23 meshes and 35 paints, UAL1243 landing clearance, WebGL tower, camera controls, and 3D aircraft inspector.',
      );
      await workbench(browser, url);
      console.log(
        'PASS workbench airport layers, scenario schedule, and catalogue-derived aircraft.',
      );
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      server.kill();
      await exited;
      if (tempDir) await rm(tempDir, { recursive: true, force: true });
    }
  }
}

await main();
