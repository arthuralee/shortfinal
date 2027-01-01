import assert from 'node:assert/strict';
import { devices, type Browser } from 'playwright';
import { practice } from '../../src/airports/sfo/scenarios/practice.scenario.ts';
import { performanceFor } from '../../src/aircraft/performance.ts';
import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  advanceShift,
  advanceToButton,
} from '../helpers/game.ts';

export async function lateGoAround(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    devices['iPhone 13'],
    true,
  );
  try {
    await namedButton(page, 'Practice').tap();
    await page.clock.pauseAt(
      new Date((await page.evaluate(() => Date.now())) + 1000),
    );
    await page.locator('#start').tap();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    const arrival = strip(page, 'SIA32');
    await arrival.tap();
    await namedButton(page, 'Clear to land').tap();
    const approach = performanceFor(
      practice.fleet['SINGAPORE 32'].type,
    ).approach;
    const touchdown = practice.checkIn / approach;
    await advanceShift(page, Math.floor((touchdown - 3) * 1000));
    await arrival.tap();
    await namedButton(page, 'Go around').tap();
    assert.ok(await page.locator('#flight-actions').isHidden());
    await arrival.tap();
    const departure = namedButton(page, 'Contact departure');
    assert.equal(await departure.count(), 0);
    await advanceShift(page, 1_500);
    await departure.tap();
    assert.equal(await arrival.count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      'PASS mobile Practice go-around enables departure handoff as the aircraft climbs.',
    );
  } finally {
    await page.close();
  }
}

export async function practiceCrossing(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1280, height: 720 } },
    true,
  );
  try {
    const start = page.locator('#start');
    const scenarios = page.getByRole('tabpanel', { name: 'Scenarios' });
    const practice = scenarios.getByRole('button', {
      name: 'Practice',
      exact: true,
    });
    await chooseWindow(page, '02:00', 1);
    assert(await start.isDisabled());
    assert.match(
      await page.locator('#missionbrief').innerText(),
      /No recorded traffic/,
    );
    await namedButton(page, 'Next traffic').click();
    assert(await page.locator('#shift-start-time').isVisible());
    const next = await page.locator('#shift-start-time').inputValue();
    assert.notEqual(next, '02:00');
    await page.locator('#start:enabled').waitFor();
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    await practice.click();
    assert(await page.locator('#shift-window').isHidden());
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    assert.equal(await page.locator('#shift-start-time').inputValue(), next);
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    await practice.click();
    await page.clock.pauseAt(
      new Date((await page.evaluate(() => Date.now())) + 1000),
    );
    await start.click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#strips .strip').count(), 4);
    const arrival = strip(page, 'SIA32');
    await namedButton(page, '8×').click();
    const advance = (seconds: number) =>
      advanceShift(page, (seconds * 1000) / 8);
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    await advance(62);
    await arrival.click();
    const menu = page.locator('#commands summary');
    await menu.click();
    await namedButton(
      page,
      'Exit at Tango, cross runway 28L, contact ground',
    ).waitFor();
    assert((await page.locator('#strips').boundingBox())!.height >= 55);
    await menu.click();
    await namedButton(page, 'Exit at Tango').click();
    assert.match(
      (await page.locator('#log').textContent()) ?? '',
      /Tango, Singapore thirty two\./i,
    );
    await advance(52);
    await arrival.click();
    await namedButton(page, 'Contact ground').click();
    await arrival.click();
    await page
      .getByText('With Ground · Will return to Tower for runway 28L')
      .waitFor();
    await strip(page, 'UAL876').click();
    await advance(25);
    assert.match(
      (await page.locator('#log').textContent()) ?? '',
      /Singapore thirty two, back with you, holding short of runway two eight left, request crossing/i,
    );
    assert.equal(await arrival.getAttribute('aria-pressed'), 'false');
    await arrival.getByText('HOLD', { exact: true }).waitFor();
    assert.equal(
      await arrival.locator('.strip-runway span').innerText(),
      '28R',
    );
    assert.equal(
      await arrival.locator('.strip-clearance-runway').innerText(),
      '28L',
    );
    await arrival.getByText('Back on Tower · Request crossing 28L').waitFor();
    await namedButton(page, 'Close').click();
    await arrival.click();
    assert.equal(await page.locator('#moves').innerText(), '00');
    await namedButton(page, 'Cross runway 28L').click();
    await arrival.getByText('XING', { exact: true }).waitFor();
    assert.equal(await arrival.locator('.strip-request').count(), 0);
    await advance(20);
    await arrival.click();
    await namedButton(page, 'Contact ground').click();
    await advance(25);
    assert.equal(await arrival.count(), 0);
    assert.equal(await page.locator('#moves').innerText(), '00');
    await advance(310);
    assert.equal(await page.locator('#moves').innerText(), '01');
    assert.deepEqual(errors, []);
    console.log(
      'PASS empty window recovery, scenario selection, named exit, and a pilot returning to Tower for 28L after an early handoff.',
    );
  } finally {
    await page.close();
  }
}

export async function unsafeLanding(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1440, height: 900 } },
    true,
  );
  try {
    await chooseWindow(page, '12:09', 7);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await advanceShift(page, 60_000);
    const departure = strip(page, 'SIA31');
    await departure.click();
    await (await advanceToButton(page, 'Cross runway 28L')).click();
    await departure.click();
    const lineup = await advanceToButton(page, 'Line up & wait');
    // Let the earlier ACA741 missed approach pass before lining up for UAL3774.
    await advanceShift(page, 60_000);
    await lineup.click();
    const arrival = strip(page, 'UAL3774');
    await arrival.click();
    await (await advanceToButton(page, 'Clear to land')).click();
    await arrival.getByText('LAND', { exact: true }).waitFor();
    await advanceShift(page, 200_000);
    const debrief = page.locator('#debrief[open]');
    await debrief.getByText('Shift failed: loss of separation').waitFor();
    await debrief
      .getByText(/SIA 31 and UAL 3774|UAL 3774 and SIA 31/)
      .waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'PASS Tower can clear a landing onto an occupied runway and the debrief reports the resulting separation failure.',
    );
  } finally {
    await page.close();
  }
}
