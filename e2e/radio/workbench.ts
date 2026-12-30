import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { type Browser } from 'playwright';
import { wav } from '../../src/server/voice.ts';
import { namedButton } from '../helpers/game.ts';

export async function radioWorkbench(browser: Browser, url: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pcm = new Uint8Array(14400);
  const requests: {
    dialogue: { transmission: string; situation: { clearance: string | null } };
  }[] = [];
  try {
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/transcribe', (route) =>
      route.fulfill({ json: { text: 'Singapore 32 are you there?' } }),
    );
    await page.route('**/api/radio/reply', (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        contentType: 'audio/wav',
        body: Buffer.from(wav([pcm], pcm.length)),
        headers: {
          'X-Pilot-Reply': encodeURIComponent('Affirm, Singapore thirty two.'),
        },
      });
    });
    await page.goto(url + '/debug/?tab=radio');
    const input = page.getByLabel('Transmission', { exact: true });
    const preview = namedButton(page, 'Preview transmission');
    const apply = namedButton(page, 'Apply to test shift');
    const speech = page.locator('#radio-test-replies');
    await input.fill('Singapore 32 runway 28 right cleared to land');
    await preview.click();
    await page.getByText('Clearance accepted', { exact: true }).waitFor();
    assert.match(await speech.innerText(), /cleared to land/i);
    assert.match(
      await page.locator('#radio-test-aircraft-facts').innerText(),
      /final/,
    );
    assert.doesNotMatch(
      await page.locator('#radio-test-aircraft-facts').innerText(),
      /final · land/,
    );
    assert.equal(requests.length, 0);
    await apply.click();
    assert.match(
      await page.locator('#radio-test-aircraft-facts').innerText(),
      /final · land/,
    );

    await input.fill('United 234 runway 28 left cleared for takeoff');
    await preview.click();
    await page.getByText('Clearance rejected', { exact: true }).waitFor();
    assert.match(
      await page.locator('#radio-test-detail').innerText(),
      /with Ramp/,
    );
    assert.equal(await apply.isVisible(), false);

    await namedButton(page, 'Record voice').click();
    const stop = namedButton(page, 'Stop recording');
    await stop.waitFor();
    await delay(500);
    await stop.click();
    await page.getByText('Transcript ready.', { exact: false }).waitFor();
    assert.equal(await input.inputValue(), 'Singapore 32 are you there?');
    await input.fill('Singapore 32, do you read?');
    await page.getByLabel('Include reply audio').check();
    await preview.click();
    await speech.getByText('Affirm, Singapore thirty two.').waitFor();
    await speech.locator('audio[controls]').waitFor();
    assert.equal(
      requests[0].dialogue.transmission,
      'Singapore 32, do you read?',
    );
    assert.equal(requests[0].dialogue.situation.clearance, 'land');
    await page
      .locator('#radio')
      .getByLabel('Scenario', { exact: true })
      .selectOption('sfoSchedule@390+30');
    await namedButton(page, 'Advance 30 s').click();
    assert.match(await page.locator('#radio-test-clock').innerText(), /30 s/);
    assert.equal(await input.inputValue(), 'Singapore 32, do you read?');
    assert.equal(await page.locator('#radio-test-result').isVisible(), false);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log(
      'PASS radio workbench previews, applied test state, voice transcription, and scenario switching.',
    );
  } finally {
    await page.close();
  }
}
