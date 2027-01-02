import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from 'playwright';
import { session } from '../../src/session/registry.ts';

export const canvasMode = ['--smoke', '--gameplay', '--radio'].some((group) =>
  process.argv.includes(group),
);
export const liveRadio = process.argv.includes('--live-radio');
export const radioLeadInMs = 4_000;
// The reference recording lasts 4.12 s. Release promptly after speech so
// predictions cannot hide behind two seconds of artificial trailing silence.
export const radioHoldMs = radioLeadInMs + 4_350;

export const strip = (page: Page, callsign: string) =>
  page.locator('#strips .strip').filter({ hasText: callsign });
export const namedButton = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
export const singaporeCheckIn =
  /Tower, Singapore thirty two, visual two eight left\./;

// Starting the next transmission at log insertion steps on the previous
// pilot. Its retry can correctly suppress a subsequent clarification.
export async function waitForPilotTurn(message: Locator) {
  await message.waitFor();
  await message.page().locator('#caption').waitFor({ state: 'hidden' });
}

export async function openGame(
  browser: Browser,
  url: string,
  options: BrowserContextOptions,
  testClock = false,
) {
  const page = await browser.newPage(options);
  if (testClock) {
    await page.clock.install();
    // On software WebGL a running virtual clock can queue new draws faster
    // than the GPU finishes them. Drive the scene one frame at a time.
    if (!canvasMode && !liveRadio)
      await page.clock.pauseAt(new Date(Date.now() + 1000));
  }
  const errors: string[] = [];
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

// Pin only the next shift seed on an offline page.
export async function seedShift(page: Page, seed: number) {
  await page.evaluate((value) => {
    const random = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (values) => {
      if (values instanceof Uint32Array && values.length === 1) {
        crypto.getRandomValues = random;
        values[0] = value;
        return values;
      }
      return random(values);
    };
  }, seed);
}

export async function openSettings(page: Page) {
  const details = page.locator('#shift-settings');
  if ((await details.getAttribute('open')) === null)
    await details.locator('summary').click();
}

export async function chooseWindow(page: Page, start: string, minutes: number) {
  await page.getByRole('tab', { name: 'Custom', exact: true }).click();
  await page.locator('#shift-start-time').fill(start);
  await page.locator('#duration-choice').selectOption('custom');
  await page.locator('#shift-duration').fill(String(minutes));
}

// Run normal simulation frames without tying time to software WebGL throughput.
export async function advanceShift(page: Page, milliseconds: number) {
  const canvases = page.locator('#cab, #cab3d, #radar, #air-radar');
  await canvases.evaluateAll((elements) =>
    elements.forEach((element) => element.setAttribute('hidden', '')),
  );
  try {
    await page.clock.runFor(milliseconds);
  } finally {
    await canvases.evaluateAll((elements) =>
      elements.forEach((element) => element.removeAttribute('hidden')),
    );
  }
}

export async function advanceToCheckIn(
  page: Page,
  scenario: string,
  flight: string,
  speed: 1 | 8 = 1,
) {
  const arrival = session(scenario)
    .fresh()
    .schedule.find((row) => row.flight === flight);
  assert(arrival?.arrival && arrival.due !== undefined);
  const fast = namedButton(page, '8×');
  if (speed === 8) await fast.click();
  await advanceShift(page, Math.ceil(((arrival.due + 2) * 1000) / speed));
  if (speed === 8) await fast.click();
}

export async function advanceToButton(page: Page, name: string, seconds = 420) {
  const button = namedButton(page, name);
  for (
    let elapsed = 0;
    elapsed < seconds && !(await button.isVisible());
    elapsed += 5
  ) {
    await advanceShift(page, 5000);
  }
  assert(await button.isVisible(), name + ' became available');
  return button;
}

export async function downloadLog(page: Page, parent: Locator, touch = false) {
  const button = parent.getByRole('button', { name: 'Download full log' });
  const pending = page.waitForEvent('download');
  if (touch) await button.tap();
  else await button.click();
  const file = await pending;
  assert.match(file.suggestedFilename(), /^short-final-SFO-.*\.txt$/);
  const text = await readFile(await file.path(), 'utf8');
  assert.match(text, /Simulation replay \(JSON\)/);
  return text;
}
