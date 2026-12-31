import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import type { Browser } from 'playwright';

export async function exerciseOverlap(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(12_000);
  const audio = await readFile(
    new URL('./fixtures/sfo-sia32-28l.webm', import.meta.url),
  );
  const requests: string[] = [];
  try {
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/readback', (route) => {
      requests.push(route.request().postDataJSON().radio);
      return route.fulfill({ contentType: 'audio/webm', body: audio });
    });
    await page.route('**/api/radio/transcribe', (route) =>
      route.fulfill({ json: { text: 'Southwest' } }),
    );
    await page.addInitScript(() => {
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.buffer && Math.abs(this.buffer.duration - 0.205) < 0.001) {
          const data = document.body.dataset;
          data.overlaps = String(Number(data.overlaps ?? 0) + 1);
        }
        start.apply(this, args);
      };
    });
    await page.goto(url);
    await page.getByRole('button', { name: 'Practice', exact: true }).click();
    const asset = page.waitForResponse('**/vhf-overlap.wav');
    await page.locator('#start').click();
    assert.equal((await asset).headers()['content-type'], 'audio/wav');
    await page.locator('#log-toggle').click();
    const interrupt = async (line: RegExp, count: number) => {
      const caption = page.locator('#caption').filter({ hasText: line });
      await caption.waitFor();
      await page.keyboard.down('Space');
      await page
        .locator('#ptt')
        .getByText('Transmitting', { exact: true })
        .waitFor();
      await caption.waitFor({ state: 'hidden' });
      await page.locator('body[data-overlaps="' + count + '"]').waitFor();
      await delay(320);
      await page.keyboard.up('Space');
      await caption.waitFor();
      assert.equal(
        await page.locator('#log .logrow').filter({ hasText: line }).count(),
        1,
      );
    };
    const visual = /Singapore thirty two, visual/i;
    await interrupt(visual, 1);
    await page
      .locator('#caption')
      .filter({ hasText: visual })
      .waitFor({ state: 'hidden' });
    const strip = page.locator('#strips .strip').filter({ hasText: 'SIA32' });
    await strip.click();
    await page
      .getByRole('button', { name: 'Clear to land', exact: true })
      .click();
    await interrupt(/Cleared to land.+Singapore/i, 2);
    const active = strip.getByText('LAND', { exact: true });
    assert.equal(await active.count(), 0);
    await active.waitFor();
    assert.equal(requests.filter((r) => r === 'visual').length, 1);
    assert.equal(requests.filter((r) => r === 'land').length, 1);
    console.log(
      'PASS stepped-on check-in and clearance replay with one VHF burst each, no extra synthesis or early landing clearance.',
    );
  } finally {
    await page.close();
  }
}
