import { practiceClearances } from '../e2e/fixtures/practice-clearances.ts';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { voiceAPI, wav } from '../src/server/voice.ts';
import { clientConfig } from '../vite.client.ts';
import { percentile } from './benchmark-simulation.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const viewport = { width: 1440, height: 900 };
const namedButton = (page, name) =>
  page.getByRole('button', { name, exact: true });
const activeStrips = (page) => page.locator('#trafficcount');

async function selectRadioMode(page, mode) {
  await page.locator('#shift-settings summary').click();
  await page.locator('#radio-mode').selectOption(mode);
}

async function resources(page, since = 0) {
  return page.evaluate((since) => {
    const summary = { downloadBytes: 0, requests: 0, meshes: 0, liveries: 0 };
    for (const entry of performance
      .getEntriesByType('navigation')
      .concat(performance.getEntriesByType('resource'))) {
      const url = new URL(entry.name);
      if (
        entry.startTime < since ||
        url.origin !== location.origin ||
        url.pathname.startsWith('/api/')
      )
        continue;
      summary.downloadBytes += entry.transferSize;
      summary.requests++;
      if (url.pathname.startsWith('/models/equipment/')) summary.meshes++;
      if (url.pathname.startsWith('/models/liveries/')) summary.liveries++;
    }
    return summary;
  }, since);
}

async function benchmarkDownloadAndFrames(browser, url) {
  const page = await browser.newPage({ viewport });
  const failures = [];
  page.on('pageerror', () => failures.push('browser exception'));
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      new URL(response.url()).pathname !== '/favicon.ico'
    ) {
      failures.push('HTTP ' + response.status());
    }
  });
  try {
    await page.goto(url);
    const start = page.locator('#start:enabled');
    await start.waitFor();
    const coldReadyMs = await page.evaluate(() => performance.now());
    await page.waitForLoadState('networkidle');
    const cold = await resources(page);
    cold.startReadyMs = coldReadyMs;
    assert(cold.downloadBytes > 0, 'Expected downloads on a cold page');

    const hardSelection = await page
      .getByRole('button', { name: 'Morning rush', exact: true })
      .evaluate((button) => {
        const now = performance.now();
        button.click();
        return now;
      });
    await start.waitFor();
    const hardReadyMs =
      (await page.evaluate(() => performance.now())) - hardSelection;
    await page.waitForLoadState('networkidle');
    const hard = await resources(page, hardSelection);
    hard.startReadyMs = hardReadyMs;
    await selectRadioMode(page, 'text');
    const startClick = await start.evaluate((button) => {
      const now = performance.now();
      button.click();
      return now;
    });
    await activeStrips(page)
      .filter({ hasText: /^[1-9]\d* ACTIVE$/ })
      .waitFor();
    const activeStripMs =
      (await page.evaluate(() => performance.now())) - startClick;
    await page.waitForLoadState('networkidle');
    const started = await resources(page, startClick);
    started.activeStripMs = activeStripMs;

    await namedButton(page, '8×').click();
    await page.evaluate(async () => {
      const nativeFrame = window.requestAnimationFrame.bind(window);
      const canvases = [...document.querySelectorAll('#cab, #radar, #air-radar')];
      let pending = [];
      window.requestAnimationFrame = (callback) => pending.push(callback);
      let now = await new Promise(nativeFrame);
      for (const canvas of canvases) canvas.hidden = true;
      // Advance the live simulation to the busy part without painting the warmup frames.
      for (let i = 0; i < 600; i++) {
        if (
          parseInt(document.getElementById('trafficcount').textContent, 10) >=
          10
        )
          break;
        const callbacks = pending;
        pending = [];
        now += 100;
        for (const callback of callbacks) callback(now);
      }
      for (const canvas of canvases) canvas.hidden = false;
      const offset = now - performance.now();
      window.requestAnimationFrame = (callback) =>
        nativeFrame((time) => callback(time + offset));
      for (const callback of pending) window.requestAnimationFrame(callback);
    });
    await activeStrips(page)
      .filter({ hasText: /^\d{2,} ACTIVE$/ })
      .waitFor();
    await namedButton(page, '8×').click();
    const frames = await page.evaluate(async () => {
      const active = () =>
        Number(
          document.getElementById('trafficcount').textContent.split(' ')[0],
        );
      const samples = [];
      let last = await new Promise(requestAnimationFrame);
      let minActive = active();
      for (let i = 0; i < 60; i++) {
        const now = await new Promise(requestAnimationFrame);
        samples.push(now - last);
        last = now;
        minActive = Math.min(minActive, active());
      }
      return { minActive, samples };
    });
    assert(
      frames.minActive >= 10,
      'Expected recorded morning rush traffic throughout frame sampling',
    );
    assert(
      await page.locator('#cab3d').isHidden(),
      'Expected the 2D Canvas view',
    );
    assert.deepEqual(failures, []);
    return {
      assets: { cold, hard, started },
      frames: {
        samples: frames.samples.length,
        minActive: frames.minActive,
        p50Ms: percentile(frames.samples, 0.5),
        p95Ms: percentile(frames.samples, 0.95),
      },
    };
  } finally {
    await page.close();
  }
}

function mockProvider(totals, expectedTranscripts, unexpected) {
  const pcm = new Uint8Array(4800);
  const audio = Buffer.from(wav([pcm], pcm.length)).toString('base64');
  return async (url, init) => {
    if (
      url === 'https://api.openai.com/v1/audio/transcriptions' &&
      expectedTranscripts.length
    ) {
      totals.transcription++;
      return Response.json({ text: expectedTranscripts.shift() });
    }
    if (
      url === 'https://api.openai.com/v1/chat/completions' &&
      init.method === 'POST'
    ) {
      const request = JSON.parse(init.body);
      let message;
      if (request.modalities?.includes('audio')) {
        totals.synthesis++;
        message = {
          audio: { data: audio, transcript: request.messages.at(-1).content },
        };
      } else {
        totals.dialogue++;
        message = {
          content: JSON.stringify({
            kind: 'question',
            instruction: null,
            answer: 'Affirm',
            advisories: [],
          }),
        };
      }
      return Response.json({ choices: [{ finish_reason: 'stop', message }] });
    }
    unexpected.push('Unexpected provider request');
    return new Response(null, { status: 400 });
  };
}

async function benchmarkPaidRadio(browser, url) {
  const page = await browser.newPage({ viewport });
  const provider = { transcription: 0, dialogue: 0, synthesis: 0 };
  const transcripts = [
    'Singapore three two, are you there?',
    'Singapore three two, runway two eight right, cleared to land',
  ];
  const unexpected = [];
  const fetch = globalThis.fetch;
  const info = console.info;
  const advance = async (seconds, lastClearance) => {
    let remaining = (seconds * 1000) / 8;
    // Web Audio runs on wall time. Let the pilot finish before fast-forwarding
    // the rest of the interval, keeping the same simulated command times.
    const readback = page.locator('#log .clearance').nth(lastClearance);
    while (remaining > 0 &&
      (!(await readback.count()) || (await page.locator('#caption').isVisible()))) {
      const step = Math.min(20, remaining);
      await delay(step);
      await page.clock.runFor(step);
      remaining -= step;
    }
    while (remaining > 0) {
      const step = Math.min(1000, remaining);
      await page.clock.runFor(step);
      remaining -= step;
    }
  };
  try {
    // Serve the real radio API with a fixture credential and no upstream network path.
    globalThis.fetch = mockProvider(provider, transcripts, unexpected);
    console.info = () => {};
    await page.route('**/api/radio/*', async (route) => {
      const request = route.request();
      if (new URL(request.url()).pathname === '/api/radio/status')
        return route.fulfill({ json: { enabled: true, speculative: false } });
      const headers = await request.allHeaders();
      headers['oai-authenticated-user-id'] = 'benchmark';
      const response = await voiceAPI(
        new Request(request.url(), {
          method: request.method(),
          headers,
          body: request.postDataBuffer(),
        }),
        { OPENAI_API_KEY: 'benchmark-fixture', RADIO_SPECULATIVE: 'false' },
      );
      if (!response.ok) unexpected.push('Radio HTTP ' + response.status);
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await Promise.all([
      page.waitForResponse('**/api/radio/status'),
      page.goto(url),
    ]);
    await page.evaluate(() => {
      for (const canvas of document.querySelectorAll('#cab, #cab3d, #radar, #air-radar'))
        canvas.hidden = true;
      window.requestAnimationFrame = (callback) =>
        window.setTimeout(() => callback(performance.now()), 100);
      window.cancelAnimationFrame = window.clearTimeout;
    });
    await namedButton(page, 'Practice').click();
    await selectRadioMode(page, 'full');
    await page.locator('#start').click();
    await page.locator('#log-toggle').click();
    await page.clock.resume();
    await page.locator('#ptt').click();
    await page.getByText('Hold to transmit', { exact: true }).waitFor();

    const transmit = async () => {
      await page.keyboard.down('Space');
      await delay(500);
      await page.keyboard.up('Space');
    };
    await transmit();
    await page
      .locator('#log')
      .getByText(/Affirm, Singapore/)
      .waitFor();
    await transmit();
    await page
      .locator('#strips .strip')
      .filter({ hasText: 'SIA32' })
      .getByText('LAND', { exact: true })
      .waitFor();
    await page.clock.pauseAt(
      new Date((await page.evaluate(() => Date.now())) + 100),
    );
    const clock = (await page.locator('#viewclock').textContent()).slice(0, 8);
    const [hour, minute, second] = clock.split(':').map(Number);
    const elapsed = hour * 3600 + minute * 60 + second - (7 * 3600 + 49 * 60);
    assert(
      elapsed >= 0 && elapsed < 30,
      'Expected the opening radio exchanges before the approach',
    );
    await namedButton(page, '8×').click();
    for (const [index, [seconds, callsign, command]] of practiceClearances.entries()) {
      await advance(index === 0 ? seconds - elapsed : seconds, index);
      const flight = page
        .locator('#strips .strip')
        .filter({ hasText: callsign });
      if (
        (await flight.getAttribute('aria-pressed')) !== 'true' ||
        (await page.locator('#flight-actions').isHidden())
      )
        await flight.click();
      if (command.startsWith('Exit at'))
        await page.locator('#commands summary').click();
      await namedButton(page, command).click();
    }
    await advance(8, practiceClearances.length);
    await page
      .locator('#debrief[open]')
      .getByText(/4 movements completed · 0 conflicts/)
      .waitFor();
    assert.deepEqual(unexpected, []);
    assert.equal(provider.transcription, 2);
    assert.equal(
      provider.dialogue,
      0,
      'The radio check and landing clearance should both resolve locally',
    );
    assert(provider.synthesis > 0, 'Expected metered readback synthesis');
    return {
      ...provider,
      total: Object.values(provider).reduce((sum, count) => sum + count, 0),
    };
  } finally {
    try {
      await page.unrouteAll({ behavior: 'wait' });
      await page.close();
    } finally {
      globalThis.fetch = fetch;
      console.info = info;
    }
  }
}

export async function benchmarkBrowser() {
  const outDir = await mkdtemp(join(tmpdir(), 'shortfinal-benchmark-'));
  let server;
  let browser;
  try {
    const config = {
      ...clientConfig,
      root,
      configFile: false,
      logLevel: 'error',
      build: {
        ...clientConfig.build,
        outDir,
        emptyOutDir: true,
        reportCompressedSize: false,
      },
    };
    await build(config);
    server = await preview({
      ...config,
      preview: { host: '127.0.0.1', port: 0 },
      plugins: [
        {
          name: 'shortfinal-benchmark-radio',
          configurePreviewServer({ middlewares }) {
            middlewares.use('/api/radio/status', (_request, response) => {
              response.setHeader('Content-Type', 'application/json');
              response.end(JSON.stringify({ enabled: false }));
            });
          },
        },
      ],
    });
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [
        '--disable-webgl',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    });
    const url = 'http://127.0.0.1:' + server.httpServer.address().port;
    const rendering = await benchmarkDownloadAndFrames(browser, url);
    const paidRadio = await benchmarkPaidRadio(browser, url);
    return { ...rendering, paidRadio, chromium: browser.version() };
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        await server?.close();
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    }
  }
}
