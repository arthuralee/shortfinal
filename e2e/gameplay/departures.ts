import assert from 'node:assert/strict';
import { type Browser } from 'playwright';
import { wav } from '../../src/server/voice.ts';
import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  advanceShift,
  advanceToButton,
} from '../helpers/game.ts';
import { radio } from '../radio/live.ts';

export async function presetCheckIns(browser: Browser, url: string) {
  const pcm = new Uint8Array(4800);
  const body = Buffer.from(wav([pcm], pcm.byteLength));
  for (const label of [
    'Early morning',
    'Afternoon operations',
    'Morning rush',
  ]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      await page.clock.install();
      await page.route('**/api/radio/status', (route) =>
        route.fulfill({ json: { enabled: true } }),
      );
      const calls: { radio: string }[] = [];
      await page.route('**/api/radio/readback', (route) => {
        calls.push(route.request().postDataJSON());
        return route.fulfill({ contentType: 'audio/wav', body });
      });
      await page.goto(url);
      await page.getByRole('button', { name: new RegExp('^' + label) }).click();
      await page.locator('#start').click();
      await page.locator('#startscreen').waitFor({ state: 'hidden' });
      await advanceShift(page, 4000);
      assert.equal(calls[0]?.radio, 'visual', `${label} first check-in`);
    } finally {
      await page.close();
    }
  }
  console.log(
    'PASS Recorded windows send the first check-in within five seconds.',
  );
}

export async function departureCrossing(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1440, height: 900 } },
    true,
  );
  try {
    await chooseWindow(page, '10:30', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    const departure = strip(page, 'UAL573');
    await departure.getByText('GATE', { exact: true }).waitFor();
    await departure.getByText('F11', { exact: true }).waitFor();
    await departure.click();
    await page.getByText('With Ramp', { exact: true }).waitFor();
    await advanceShift(page, 10_000);
    await departure.getByText('PUSH', { exact: true }).waitFor();
    await page.getByText('With Ramp', { exact: true }).waitFor();
    await advanceShift(page, 30_000);
    await page.getByText('With Ground', { exact: true }).waitFor();
    for (const runway of ['01L', '01R', '28L']) {
      const cross = await advanceToButton(page, 'Cross runway ' + runway);
      const cell = departure.locator('.strip-runway');
      assert.equal((await cell.textContent()) ?? '', '28RF11');
      const crossing = departure.locator('.strip-clearance-runway');
      assert.equal((await crossing.textContent()) ?? '', runway);
      assert.equal(await namedButton(page, 'Clear for takeoff').count(), 0);
      await cross.click();
      await departure.getByText('XING', { exact: true }).waitFor();
      assert.equal((await cell.textContent()) ?? '', '28RF11');
      assert.equal((await crossing.textContent()) ?? '', runway);
      if (runway !== '28L') await departure.click();
    }
    await advanceShift(page, 65_000);
    await departure.getByText('HOLD', { exact: true }).waitFor();
    assert.equal(
      (await departure.locator('.strip-runway').textContent()) ?? '',
      '28RF11',
    );
    await departure.click();
    await namedButton(page, 'Clear for takeoff').waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'PASS UAL573 pushes from the gate, crosses three runways on Tower clearance, and holds at 28R for takeoff.',
    );
  } finally {
    await page.close();
  }
}
