import assert from 'node:assert/strict';
import { type Browser } from 'playwright';
import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  openSetupDetails,
  advanceToCheckIn,
} from '../helpers/game.ts';

export async function sfo(browser: Browser, url: string) {
  const { page, errors, resources } = await openGame(
    browser,
    url,
    { viewport: { width: 1100, height: 720 } },
    true,
  );
  try {
    await chooseWindow(page, '17:00', 60);
    await openSetupDetails(page, 'shift-settings');
    await page.getByLabel('Weather').selectOption('fog');
    const tower = page.locator('#cab3d.ready');
    await page.locator('#start:enabled').waitFor();
    assert.equal(
      resources.some(
        (path) => path.startsWith('/models/') || path.startsWith('/terrain/'),
      ),
      false,
    );
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.waitForLoadState('networkidle');
    for (let frame = 0; frame < 30 && !(await tower.isVisible()); frame++) {
      await page.clock.runFor(105);
    }
    await tower.waitFor({ timeout: 30_000 });
    assert.match(await page.locator('.visibility').innerText(), /^IFR · 2 SM$/);
    assert(await page.locator('#rain-glass').isHidden());
    await page.getByText('SEP 30 · PDT', { exact: true }).waitFor();
    await page
      .locator('#runwayread')
      .filter({ hasText: '01 / 28 CLEAR' })
      .waitFor();
    const bearing = await page.locator('#bearing').innerText();
    await page.mouse.move(340, 190);
    await page.mouse.wheel(0, -150);
    await page.locator('#bearing').filter({ hasNotText: bearing }).waitFor();
    await page.mouse.wheel(0, 150);
    await page.locator('#bearing').filter({ hasText: bearing }).waitFor();
    await page.mouse.down();
    await page.mouse.move(420, 195, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await page.locator('#bearing').innerText(), bearing);
    await page.keyboard.press('r');
    assert.equal(await page.locator('#bearing').innerText(), bearing);
    await advanceToCheckIn(page, 'sfoSchedule@1020+60', 'UAL1243');
    await page.clock.runFor(64);
    await tower.waitFor({ timeout: 30_000 });
    const arrival = strip(page, 'UAL1243');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    await arrival.getByText('LAND', { exact: true }).waitFor();
    assert.equal(await namedButton(page, 'Inspect 3D').count(), 0);
    await page.locator('#paused-banner').waitFor({ state: 'hidden' });
    assert(resources.includes('/models/equipment/b738-scimitar.glb'));
    assert(resources.includes('/models/liveries/ual-b738.webp'));
    assert(
      !resources.includes('/models/liveries/ual-b753.webp'),
      'Later aircraft should not load with the first arrival',
    );
    assert.ok(
      resources.includes('/terrain/sfo-detail-apron.webp') &&
        !resources.includes('/terrain/sfo-airfield-update.webp'),
      'Use the public-domain apron imagery without the retired mosaic.',
    );
    assert.ok(
      await tower.evaluate(
        (canvas: HTMLCanvasElement) =>
          canvas.width > 0 &&
          canvas.height > 0 &&
          Boolean(canvas.getContext('webgl2')),
      ),
    );
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

export async function workbench(browser: Browser, url: string) {
  const { page, errors } = await openGame(browser, url + '/debug/', {
    viewport: { width: 1280, height: 800 },
  });
  try {
    assert.equal(
      await page.locator('#plan-canvas').getAttribute('aria-label'),
      'SFO airport plan',
    );
    const sources = page.locator('#plan-sources a');
    assert.equal(await sources.count(), 6);
    await sources
      .filter({ hasText: 'Terminal apron' })
      .waitFor({ state: 'attached' });
    await page.locator('#plan-aerial').click();
    assert.equal(
      await page.locator('#plan-aerial').getAttribute('aria-pressed'),
      'false',
    );
    await page.locator('#tab-scenarios').click();
    await page.locator('#scenario-mode').selectOption('sfoPacific');
    assert.equal(await page.locator('#scenario-flights tr').count(), 4);
    assert.match(
      (await page.locator('#scenario-period').textContent()) ?? '',
      /SFO local/,
    );
    await page.goto(
      url + '/debug/?tab=aircraft&aircraft=b738-scimitar&view=fallback',
    );
    await page.locator('#fallback-view').waitFor({ state: 'visible' });
    assert.equal(
      (await page.locator('#aircraft-title').textContent()) ?? '',
      'B738 · Unpainted',
    );
    assert.equal(await page.locator('#show-atlas').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
