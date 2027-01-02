import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { type Browser } from 'playwright';
import { wav } from '../../src/server/voice.ts';
import {
  strip,
  namedButton,
  chooseWindow,
  advanceShift,
  advanceToCheckIn,
  singaporeCheckIn,
  waitForPilotTurn,
} from '../helpers/game.ts';

export async function confirmLineupByVoice(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  let transcript = '';
  let proposals = 0;
  try {
    await page.clock.install();
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/transcribe', (route) =>
      route.fulfill({ json: { text: transcript } }),
    );
    await page.route('**/api/radio/readback', (route) =>
      route.fulfill({
        contentType: 'audio/wav',
        body: Buffer.from(wav([new Uint8Array(14400)], 14400)),
      }),
    );
    await page.route('**/api/radio/reply', (route) => {
      proposals++;
      return route.fulfill({ status: 503 });
    });
    await page.goto(url);
    await chooseWindow(page, '13:33', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await namedButton(page, 'Next call').click();
    const flight = strip(page, 'DAL977');
    await flight.locator('[data-state="HOLD"]').waitFor();
    await advanceShift(page, 61000);
    await page.locator('#log-toggle').click();
    const log = page.locator('#log');
    const waitForSilence = () =>
      page.locator('#caption').waitFor({ state: 'hidden' });
    const say = async (text: string) => {
      transcript = 'Delta nine seventy seven, ' + text;
      await page.keyboard.down('Space');
      await page
        .locator('#ptt')
        .getByText('Transmitting', { exact: true })
        .waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    await say('say position');
    await log
      .getByText(/holding short of runway zero one right, Delta/i)
      .waitFor();
    await waitForSilence();
    await say('are you guys ready for departure?');
    await log
      .getByText(
        /Delta nine seventy seven, ready for departure, runway zero one right/i,
      )
      .waitFor();
    assert.equal(await flight.locator('[data-state="HOLD"]').count(), 1);
    await waitForSilence();
    await say('ready for immediate?');
    await log.getByText(/Ready for immediate departure, Delta/i).waitFor();
    await waitForSilence();
    await say('say again');
    await log
      .getByText(/Ready for immediate departure, Delta/i)
      .nth(1)
      .waitFor();
    await waitForSilence();
    await say('stand by');
    await log.getByText(/Standing by, Delta/i).waitFor();
    await waitForSilence();
    console.log(
      'PASS DAL977 position, immediate readiness, repeat and standby via browser push-to-talk.',
    );
    await say('runway zero one right land and wait');
    await log.getByText(/Confirm line up and wait/i).waitFor();
    await waitForSilence();
    assert.equal(await flight.locator('[data-state="HOLD"]').count(), 1);
    await say('affirmative');
    await log
      .locator('.clearance')
      .filter({ hasText: /line up and wait/i })
      .waitFor();
    await waitForSilence();
    await advanceShift(page, 24000);
    await flight.locator('[data-state="LUW"]').waitFor();
    assert.equal(proposals, 0);
    console.log(
      'PASS an addressed confirmation after the pilot question lines up DAL977 without an AI proposal.',
    );
  } finally {
    await page.close();
  }
}

export async function pilotDialogue(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const pcm = new Uint8Array(14400);
  const audio = {
    contentType: 'audio/wav',
    body: Buffer.from(wav([pcm], pcm.length)),
  };
  const requests: {
    dialogue: { transmission: string; situation: { clearance: string | null } };
  }[] = [];
  const advisory = 'caution birds reported near the ramp';
  let transcript =
    'Singapore 32 runway 28 left cleared to land or still waiting';
  try {
    await page.clock.install();
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/transcribe', (route) =>
      route.fulfill({ json: { text: transcript } }),
    );
    await page.route('**/api/radio/readback', (route) => route.fulfill(audio));
    await page.route('**/api/radio/reply', (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length > 1)
        return route.fulfill({
          json: {
            instruction: 'runway 28L cleared to land',
            ...(requests.length === 3 ? { advisories: [advisory] } : {}),
          },
        });
      return route.fulfill({
        ...audio,
        headers: {
          'X-Pilot-Reply': encodeURIComponent(
            'Negative, Singapore thirty two.',
          ),
        },
      });
    });
    await page.goto(url);
    await chooseWindow(page, '09:12', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceToCheckIn(page, 'sfoSchedule@552+1', 'SIA32');
    const log = page.locator('#log');
    await waitForPilotTurn(log.getByText(singaporeCheckIn));
    await page.getByText('Hold to transmit', { exact: true }).waitFor();
    const transmit = async () => {
      await page.keyboard.down('Space');
      await page
        .locator('#ptt')
        .getByText('Transmitting', { exact: true })
        .waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    await transmit();
    await waitForPilotTurn(log.getByText('Negative, Singapore thirty two.'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].dialogue.situation.clearance, null);
    assert.equal(requests[0].dialogue.transmission, transcript);
    const plane = strip(page, 'SIA32');
    assert.equal(await plane.getByText('LAND', { exact: true }).count(), 0);
    transcript = 'Singapore 32 are you cleared to land runway 28 left?';
    await transmit();
    await waitForPilotTurn(log.getByText(/Singapore thirty two, say again/i));
    assert.equal(requests.length, 2);
    assert.equal(await plane.getByText('LAND', { exact: true }).count(), 0);
    transcript =
      'Singapore 32 you are cleared to land runway 28 left, ' + advisory;
    await page.locator('#hint').click();
    await page
      .locator('#hint-words')
      .filter({ hasText: /cleared to land/i })
      .waitFor();
    assert.equal(requests.length, 2);
    await transmit();
    await plane.getByText('LAND', { exact: true }).waitFor();
    await page
      .locator('#hint-title')
      .filter({ hasText: 'Traffic changed' })
      .waitFor();
    assert.equal(await page.locator('#hint-words').innerText(), '');
    await page.locator('#hint-refresh').click();
    assert.match(
      await page.locator('#hint-reason').innerText(),
      /landing clearance|reading back/i,
    );
    await page.getByRole('button', { name: 'Dismiss hint' }).click();
    const landing = log
      .locator('.clearance')
      .filter({ hasText: /cleared to land/i });
    await landing.waitFor();
    assert.equal(await landing.filter({ hasText: advisory }).count(), 0);
    assert.equal(
      await log.locator('.tx').filter({ hasText: transcript }).count(),
      1,
    );
    assert.equal(await log.getByText('No pilot reply received.').count(), 0);
    assert.equal(requests.length, 3);
    assert.equal(await plane.getAttribute('aria-pressed'), 'false');
    transcript = 'Singapore 32 go around';
    await transmit();
    await log.locator('.tx').filter({ hasText: transcript }).waitFor();
    await plane.getByText('LAND', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await plane.getAttribute('aria-pressed'), 'false');
    assert.equal(
      requests.length,
      3,
      'A standard clearance bypasses the dialogue model.',
    );
    console.log(
      'PASS push-to-talk questions, an AI proposal with a verified advisory, and direct clearances.',
    );
  } finally {
    await page.close();
  }
}
