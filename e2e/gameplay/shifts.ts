import assert from 'node:assert/strict';
import { type Browser } from 'playwright';
import { checkMobileRadars } from '../radar-controls.ts';

import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  openSettings,
  advanceShift,
} from '../helpers/game.ts';

export async function sessionChoices(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
    true,
  );
  try {
    await page.getByRole('tab', { name: 'Custom', exact: true }).tap();
    const select = page.locator('#duration-choice');
    await select.selectOption('continuous');
    await page.getByRole('button', { name: /^23:00–23:30/ }).tap();
    assert.equal(await select.inputValue(), 'continuous');
    assert(!(await page.locator('#shift-duration').isVisible()));
    await page.locator('#shift-start-time').fill('23:59');
    await openSettings(page);
    await page.locator('#radio-mode').selectOption('text');
    await page.locator('#start').tap();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    assert(!(await page.locator('#score-progress').isVisible()));
    await page.locator('[data-speed="8"]').tap();
    await advanceShift(page, 8200);
    assert.match(await page.locator('#viewclock').innerText(), /^00:00:/);
    await page.locator('#pause').tap();
    await page.locator('#end-session').tap();
    await page.locator('#debrief[open]').waitFor();
    assert.doesNotMatch(await page.locator('#summary').innerText(), /points|★/);
    await page.locator('#choose-again').tap();
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).tap();
    await namedButton(page, 'Ramp release').tap();
    assert.match(
      await page.locator('#shift-timing').innerText(),
      /six minutes/,
    );
    assert(!(await page.locator('#shift-start-time').isVisible()));
    await page.locator('#scoring').check();
    assert.match(
      await page.locator('#scoring-guide').innerText(),
      /17 safe movements/,
    );
    await page.locator('#start').tap();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#pause').tap();
    await page.locator('#end-session').tap();
    await page.locator('#debrief[open]').waitFor();
    assert.match(
      await page.locator('#summary').innerText(),
      /Ramp release.*No rating recorded/s,
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS Mobile continuous midnight, manual closure and scored scenario selection.',
    );
  } finally {
    await page.close();
  }
}

export async function quietTimeControls(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
    true,
  );
  try {
    await chooseWindow(page, '13:33', 1);
    await openSettings(page);
    await page.locator('#radio-mode').selectOption('text');
    await page.locator('#scoring').check();
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    // Compare the maps while the scopes are live and no aircraft are moving.
    await checkMobileRadars(page);
    const flight = strip(page, 'DAL977');
    const next = namedButton(page, 'Next call');
    await next.tap();
    await flight.locator('[data-state="HOLD"]').waitFor();
    assert.equal(await next.count(), 0);
    await flight.tap();
    await namedButton(page, 'Line up & wait').tap();
    if (await flight.locator('[data-state="WAIT"]').count()) {
      await next.tap();
      await flight.locator('[data-state="HOLD"]').waitFor();
      await flight.tap();
      await namedButton(page, 'Line up & wait').tap();
    }
    await advanceShift(page, 24_000);
    await flight.locator('[data-state="LUW"]').waitFor();
    assert.match(
      await flight.locator('.strip-elapsed').innerText(),
      /^00:2[3-6]$/,
    );
    await flight.tap();
    await namedButton(page, 'Clear for takeoff').tap();
    await next.tap();
    await flight.locator('[data-state="AIR"][data-pending="true"]').waitFor();
    assert.equal(await flight.locator('.strip-elapsed').count(), 0);
    await flight.tap();
    await namedButton(page, 'Contact departure').tap();
    const finish = namedButton(page, 'Finish shift');
    const bounds = await finish.boundingBox();
    assert.ok(bounds && bounds.x + bounds.width <= 390);
    await finish.tap();
    await page
      .locator('#debrief[open]')
      .getByText(/1 movement completed · 0 conflicts/)
      .waitFor();
    assert.match(
      await page.locator('#summary .rating').innerText(),
      /★★★.*100 points.*New personal best/s,
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS Next call stops at lineup and airborne handoff, then Finish shift completes the quiet tail.',
    );
  } finally {
    await page.close();
  }
}

export async function rainstormShift(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
    true,
  );
  try {
    await openSettings(page);
    await page.locator('#radio-mode').selectOption('text');
    const weather = page.locator('#weather');
    await weather.selectOption('fog');
    const storm = namedButton(page, 'Rainstorm');
    await storm.tap();
    assert(await weather.isHidden());
    assert.match(
      await page.locator('#missionbrief').innerText(),
      /26 recorded movements/,
    );
    await page.getByRole('tab', { name: 'Custom', exact: true }).tap();
    assert(await weather.isVisible());
    assert.equal(await weather.inputValue(), 'fog');
    await weather.selectOption('fair');
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).tap();
    assert.equal(await storm.getAttribute('aria-pressed'), 'true');
    await page.locator('#start').tap();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await advanceShift(page, 1000);
    assert.equal(await page.locator('.wind').textContent(), '160°T / 11 KT');
    assert.equal(
      await page.locator('.visibility').textContent(),
      'MVFR · 6 SM',
    );
    assert(await page.locator('#rain-glass').isVisible());
    await page.locator('[data-speed="8"]').tap();
    await advanceShift(page, 12000);
    assert.match(await strip(page, 'SKW5412').innerText(), /19R/);
    assert.match(
      (await page.locator('#log').textContent()) ?? '',
      /SKW 5412 .*final runway one nine right/i,
    );
    assert.deepEqual(errors, []);
    console.log('PASS Rainstorm opens with recorded weather and 19R traffic.');
  } finally {
    await page.close();
  }
}
