import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { type Browser, type Request } from 'playwright';

import {
  radioHoldMs,
  strip,
  singaporeCheckIn,
  openGame,
  chooseWindow,
  advanceToCheckIn,
} from '../helpers/game.ts';

export async function radio(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1280, height: 800 } },
    true,
  );
  const uploads: Request[] = [];
  let speechModel: string | undefined, wireFormat: string | undefined;
  let readbackTtfbMs: number | undefined;
  let speculative = false;
  page.on('response', (response) => {
    if (
      new URL(response.url()).pathname !== '/api/radio/readback' ||
      !response.ok()
    )
      return;
    if (response.request().postDataJSON()?.radio !== 'land') return;
    const { requestStart, responseStart } = response.request().timing();
    if (requestStart >= 0 && responseStart >= requestStart)
      readbackTtfbMs = Math.round(responseStart - requestStart);
    speechModel = response.headers()['x-radio-voice-model'];
    wireFormat = response.headers()['content-type'];
  });
  const live = process.env.RADIO_LIVE_TRANSCRIPTION !== 'false';
  let pcmBytes = 0;
  const sentMs = () => pcmBytes / 48; // 24 kHz mono PCM16
  let pcmFrames = 0,
    commits = 0,
    finals = 0,
    partialBeforeRelease = false,
    released = false;
  let liveFailure: string | undefined;
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/api/radio/live') return;
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') {
        pcmFrames++;
        pcmBytes += payload.byteLength;
      } else if (JSON.parse(payload).type === 'commit') commits++;
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const event = JSON.parse(payload);
      if (event.type === 'partial' && !released) partialBeforeRelease = true;
      if (event.type === 'final') finals++;
      if (event.type === 'error') liveFailure = event.code;
    });
  });
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/radio/transcribe') uploads.push(request);
    if (
      path === '/api/radio/readback' &&
      request.postDataJSON()?.radio === 'land' &&
      finals === 0
    )
      speculative = true;
  });
  try {
    await chooseWindow(page, '09:12', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceToCheckIn(page, 'sfoSchedule@552+1', 'SIA32');
    await page
      .locator('#log')
      .getByText(singaporeCheckIn)
      .waitFor({ timeout: 15_000 });
    await page.getByText('Hold to transmit', { exact: true }).waitFor();

    await page.keyboard.down('Space');
    await page
      .locator('#ptt')
      .getByText('Transmitting', { exact: true })
      .waitFor();
    // Keep recording through the lead-in and the complete four-second call.
    if (live) {
      // Chromium's audio clock can lag wall time on a busy host. Release on
      // the first complete frame past the fixture, never on a model result.
      const deadline = performance.now() + radioHoldMs + 4000;
      while (
        sentMs() < radioHoldMs &&
        performance.now() < deadline &&
        !liveFailure
      )
        await delay(20);
    } else await delay(radioHoldMs);
    assert.equal(uploads.length, 0, 'No fallback upload before release');
    assert.equal(commits, 0);
    assert.equal(finals, 0);
    if (live)
      assert(
        sentMs() >= radioHoldMs,
        'Incomplete live microphone fixture before release',
      );
    released = true;
    const releaseSent = performance.now();
    await page.keyboard.up('Space');
    const keyUpRoundTripMs = Math.round(performance.now() - releaseSent);

    await strip(page, 'SIA32').getByText('LAND', { exact: true }).waitFor();
    if (live) {
      assert.equal(
        uploads.length,
        0,
        'Unexpected transcription fallback: ' + (liveFailure ?? 'disconnected'),
      );
      assert.equal(commits, 1);
      assert.equal(finals, 1);
      console.log(
        'Realtime microphone frames',
        pcmFrames,
        'partial before release',
        partialBeforeRelease,
      );
    } else {
      assert.equal(uploads.length, 1);
      const transcription = await uploads[0].response();
      assert.equal(transcription?.status(), 200);
      assert.match(
        transcription.headers()['content-type'],
        /text\/event-stream/,
      );
    }
    const timing = page
      .locator('#radio-timing')
      .filter({ hasText: /^Last readback / });
    await timing.waitFor({ state: 'attached', timeout: 25_000 });
    assert.equal(
      speechModel,
      process.env.RADIO_REALTIME_VOICE === 'false'
        ? 'gpt-audio-1.5'
        : 'gpt-realtime-2.1',
    );
    assert.equal(
      wireFormat,
      process.env.RADIO_STREAM_PLAYBACK === 'false' ? 'audio/wav' : 'audio/pcm',
    );
    console.log(
      'Landing readback',
      speechModel,
      wireFormat,
      'requested before live final',
      live && speculative,
    );
    console.log('Browser timing', { keyUpRoundTripMs, readbackTtfbMs });
    const log = await page.locator('#log').innerText();
    assert.match(log, /YOU.+Singapore/i);
    assert.match(log, /SIA 32.+cleared to land/i);
    await page.locator('#pause').click();
    await page
      .locator('#ptt')
      .getByText('Mic off', { exact: true })
      .waitFor({ state: 'attached' });
    console.log(
      'PASS live arrival check-in, push-to-talk, transcription, SFO clearance, readback playback, and mic disarm.',
    );
    console.log(await timing.textContent());
  } catch (error) {
    console.error({
      requests: errors,
      sentMs: sentMs(),
      liveFailure,
      commits,
      finals,
      uploads: uploads.length,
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
