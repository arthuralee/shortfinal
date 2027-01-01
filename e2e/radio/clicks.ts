import { practiceClearances } from '../fixtures/practice-clearances.ts';
import assert from 'node:assert/strict';
import { type Browser, type Page } from 'playwright';
import { wav } from '../../src/server/voice.ts';
import {
  strip,
  namedButton,
  singaporeCheckIn,
  chooseWindow,
  openSettings,
  advanceShift,
  advanceToCheckIn,
  downloadLog,
} from '../helpers/game.ts';
import { radio } from '../radio/live.ts';

export async function clickRadio(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.clock.install();
  let startTower!: () => void, startPilot!: () => void;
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
    await chooseWindow(page, '09:12', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceToCheckIn(page, 'sfoSchedule@552+1', 'SIA32');
    const caption = page.locator('#caption');
    const log = page.locator('#log');
    await log.getByText(singaporeCheckIn).waitFor();
    await caption.waitFor({ state: 'hidden' });

    const arrival = strip(page, 'SIA32');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    const cleared = arrival.getByText('LAND', { exact: true });
    assert.equal(await cleared.count(), 0);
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

    assert.equal(
      await cleared.count(),
      0,
      'Controller playback cannot release a clearance',
    );
    startPilot();
    await caption
      .filter({ hasText: 'SIA 32' })
      .getByText(/cleared to land/i)
      .waitFor();
    assert.equal(
      await log
        .locator('.clearance')
        .getByText(/cleared to land/i)
        .count(),
      1,
    );
    assert.equal(await cleared.count(), 0, 'Pilot is still speaking');
    assert.equal(await page.locator('#audio').count(), 0);
    assert.ok(await page.locator('#resume-audio').isHidden());
    await caption.waitFor({ state: 'hidden' });
    await cleared.waitFor();
    console.log(
      'PASS click radio captions and log follow tower and pilot playback.',
    );
  } finally {
    startTower();
    startPilot();
    await page.close();
  }
}

async function finishPracticeWithClicks(page: Page) {
  await namedButton(page, '8×').click();
  const readbacks = page.locator('#log .clearance');
  for (const [seconds, callsign, clearance] of practiceClearances) {
    if (seconds) await advanceShift(page, (seconds * 1000) / 8);
    await strip(page, callsign).click();
    if (clearance.startsWith('Exit at'))
      await page.locator('#commands summary').click();
    const command = namedButton(page, clearance);
    assert(await command.isVisible(), `${callsign} can ${clearance}`);
    // HTTP retries run outside the virtual clock. In these two silent modes,
    // the new log line releases the clearance. With audio it marks speech onset.
    const reply = readbacks
      .nth(await readbacks.count())
      .describe(`${callsign} fallback readback for ${clearance}`);
    await command.click();
    assert.ok(await page.locator('#flight-actions').isHidden(), clearance);
    await reply.waitFor();
    if (clearance.startsWith('Exit at')) {
      const expected =
        callsign === 'SIA32'
          ? /Tango, cross two eight left, over to ground, Singapore/i
          : /Delta, cross two eight left, over to ground, United/i;
      assert.match(await reply.innerText(), expected);
    }
  }
  await advanceShift(page, 500);
  const debrief = page.locator('#debrief[open]');
  await debrief.getByText('Frequency closed', { exact: true }).waitFor();
  await debrief.getByText(/4 movements completed · 0 conflicts/).waitFor();
  const exported = await downloadLog(page, debrief);
  assert.match(exported, /sfoPacific/);
  assert.match(exported, /4 movements · 0 conflicts/);
  assert.match(exported, /cleared to land, Singapore/i);
  assert.match(exported, /contact NorCal Departure/i);
  const stats = debrief.locator('#radio-stats');
  await stats.locator('summary').click();
  await stats.getByText('Accepted commands', { exact: true }).waitFor();
  const history = debrief.locator('#radio-history');
  await history.locator('summary').click();
  await history
    .locator('.tx')
    .getByText(/cleared to land.*Singapore|Singapore.*cleared to land/i)
    .waitFor();
  await history
    .locator('.clearance')
    .getByText(/cleared to land, Singapore/i)
    .waitFor();
}

export async function practiceRadioFallbacks(browser: Browser, url: string) {
  const pcm = new Uint8Array(4_800);
  const audio = Buffer.from(wav([pcm], pcm.byteLength));
  for (const fixture of [
    'unavailable',
    'provider failure',
    'text',
    'pilot',
    'budget exhausted',
  ] as const) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    const requests: { path: string; station?: string; radio?: string }[] = [];
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(8_000);
    try {
      const complete =
        fixture === 'unavailable' || fixture === 'provider failure';
      if (complete) {
        await page.clock.install();
        await page.clock.pauseAt(new Date(Date.now() + 1_000));
      }
      await page.route('**/api/radio/*', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/radio/status')
          return route.fulfill({
            json: { enabled: fixture !== 'unavailable' },
          });
        const cue =
          path === '/api/radio/readback' && route.request().postDataJSON();
        requests.push({ path, station: cue?.station, radio: cue?.radio });
        if (fixture === 'provider failure')
          return route.fulfill({
            status: 502,
            json: { code: 'provider_connection_failed' },
          });
        if (fixture === 'budget exhausted')
          return route.fulfill({
            status: 429,
            json: { code: 'radio_budget_exhausted' },
          });
        return route.fulfill({ contentType: 'audio/wav', body: audio });
      });
      await page.goto(url);
      if (complete) {
        // Each frame still advances the simulation, even at a lower render rate.
        await page.evaluate(() => {
          window.requestAnimationFrame = (callback) =>
            window.setTimeout(() => callback(performance.now()), 100);
          window.cancelAnimationFrame = window.clearTimeout;
        });
      }
      await namedButton(page, 'Practice').click();
      if (fixture === 'pilot' || fixture === 'text') {
        await openSettings(page);
        await page.locator('#radio-mode').selectOption(fixture);
      }
      const challenge = fixture === 'text' || fixture === 'pilot';
      const option = page.locator('#pilot-errors');
      assert.equal(await option.isChecked(), false);
      if (challenge) await option.check();
      if (challenge || complete) {
        // Hold crew timing constant across the scripted shifts. With pilot
        // errors enabled this also triggers the first arrival's clarification.
        await page.evaluate(() => {
          const random = crypto.getRandomValues.bind(crypto);
          crypto.getRandomValues = (values) => {
            if (values instanceof Uint32Array && values.length === 1) {
              crypto.getRandomValues = random;
              values[0] = 22;
              return values;
            }
            return random(values);
          };
        });
      }
      await page.locator('#start').click();
      await page.locator('#startscreen').waitFor({ state: 'hidden' });
      await page.locator('#log-toggle').click();
      const log = page.locator('#log');
      const tx = (line: RegExp) => log.locator('.tx').getByText(line);
      const readback = (line: RegExp) =>
        log.locator('.clearance').getByText(line);
      await log
        .getByText(/Tower, Singapore thirty two, visual for two eight right\./)
        .waitFor();
      const arrival = strip(page, 'SIA32');
      await arrival.click();
      await namedButton(page, 'Clear to land').click();
      await tx(/cleared to land/i).waitFor();
      if (challenge) {
        await log
          .getByText(/copied runway two eight left, say again/i)
          .waitFor();
        assert.equal(await readback(/cleared to land/i).count(), 0);
        assert.equal(
          await arrival.getByText('LAND', { exact: true }).count(),
          0,
        );
        await arrival.click();
        await namedButton(page, 'Clear to land').click();
        if (fixture === 'pilot')
          assert.equal(
            requests.filter(({ radio }) => radio === 'confirmParallel').length,
            1,
          );
      }
      await readback(/cleared to land/i).waitFor();
      if (complete) await page.clock.runFor(100);
      await arrival.getByText('LAND', { exact: true }).waitFor();

      if (complete) await finishPracticeWithClicks(page);
      if (fixture === 'unavailable' || fixture === 'text')
        assert.deepEqual(requests, []);
      if (fixture === 'text') assert(await page.locator('#ptt').isDisabled());
      if (fixture === 'provider failure') {
        for (const radio of ['cross', 'departure']) {
          assert.equal(
            requests.filter((r) => !r.station && r.radio === radio).length,
            4,
            `Two ${radio} readbacks should each retry once before text fallback`,
          );
        }
      }
      if (fixture === 'pilot') {
        assert(requests.some(({ radio }) => radio === 'land'));
        assert(
          requests.every(
            ({ path, station }) =>
              path === '/api/radio/readback' && station !== 'tower',
          ),
        );
      }
      if (fixture === 'budget exhausted') {
        const deniedRequests = requests.length;
        assert(deniedRequests > 0);
        await page
          .locator('#radio-availability')
          .getByText(/Daily radio limit reached/)
          .waitFor();
        assert(await page.locator('#ptt').isDisabled());
        await arrival.click();
        await namedButton(page, 'Go around').click();
        await arrival.getByText('G/A', { exact: true }).waitFor();
        await tx(/go around/i).waitFor();
        await readback(/going around/i).waitFor();
        assert.equal(requests.length, deniedRequests);
      }
      assert.deepEqual(errors, []);
      console.log(`PASS Practice radio with ${fixture}.`);
    } finally {
      await page.close();
    }
  }
}
