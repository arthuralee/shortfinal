import assert from 'node:assert/strict';
import {
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from 'playwright';
import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  openSettings,
  advanceShift,
  advanceToCheckIn,
  downloadLog,
} from '../helpers/game.ts';

async function checkPauseMenu(page: Page, mobile: boolean) {
  const pause = page.locator('#pause');
  const menu = page.locator('#paused-banner');
  const speed = page.locator('#simulation-speed [data-speed="4"]');
  assert.equal(await page.locator('#fullscreen').count(), 0);
  assert.ok(await page.locator('#simulation-speed #viewclock').isVisible());
  if (mobile) await pause.tap();
  else {
    await page.mouse.move(340, 195);
    await page.mouse.down();
    await page.mouse.move(385, 195);
    await page.keyboard.press('Escape');
    const bearing = await page.locator('#bearing').innerText();
    await page.mouse.move(555, 195);
    await page.mouse.up();
    assert.equal(await page.locator('#bearing').innerText(), bearing);
  }
  await menu.waitFor();
  assert.ok(await menu.evaluate((el) => el.matches(':modal')));
  const clock = await page.locator('#viewclock').innerText();
  const target = await speed.boundingBox();
  assert.ok(target);
  const x = target.x + target.width / 2,
    y = target.y + target.height / 2;
  if (mobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.keyboard.press('d');
  await page.keyboard.press('f');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  assert.ok(await menu.evaluate((el) => el.contains(document.activeElement)));
  assert.equal(await speed.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => !!document.fullscreenElement), false);
  assert.ok(
    await page.locator('.desk').evaluate((el) => !el.hasAttribute('inert')),
  );
  await advanceShift(page, 1100);
  assert.equal(await page.locator('#viewclock').innerText(), clock);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  if (mobile) await speed.tap();
  else await speed.click();
  assert.equal(await speed.getAttribute('aria-pressed'), 'true');
  await speed.click();
  assert.equal(await speed.getAttribute('aria-pressed'), 'false');
}

async function checkWorkstationOverlays(
  page: Page,
  arrival: Locator,
  mobile: boolean,
) {
  const activate = (control: Locator) =>
    mobile ? control.tap() : control.click();
  const layout = () =>
    page.evaluate(() => [
      document.documentElement.scrollHeight,
      ...Array.from(
        document.querySelectorAll(
          '#viewport,.desk,.radio,#radar,#air-radar,#strips',
        ),
        (element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return [x, y, width, height];
        },
      ),
    ]);
  const initial = await layout();
  const log = page.locator('#log-toggle');
  await activate(log);
  await page.locator('#communications').waitFor();
  const text = await downloadLog(page, page.locator('#communications'), mobile);
  assert.match(text, /sfoSchedule@1020\+5/);
  assert.match(text, /UAL 1243/);
  assert.deepEqual(
    await layout(),
    initial,
    'opening Log must not resize the workstation',
  );
  await activate(log);
  const menu = page.locator('#flight-actions');
  assert.ok(await menu.isHidden());
  const hint = page.locator('#hint');
  const panel = page.locator('#hint-panel');
  assert.ok(await panel.isHidden());
  await activate(hint);
  assert.equal(await page.locator('#hint-title').innerText(), 'Clear to land');
  assert.match(
    await page.locator('#hint-words').innerText(),
    /United twelve forty three, runway .*cleared to land/,
  );
  assert.deepEqual(await layout(), initial);
  assert.equal(await arrival.getAttribute('aria-pressed'), 'false');
  await activate(page.locator('#hint-select'));
  await menu.getByText(/UAL 1243/).waitFor();
  assert.ok(await panel.isHidden());
  assert.equal(await arrival.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  if (mobile) await activate(hint);
  else await hint.press('Space');
  await activate(page.locator('#hint-all'));
  assert.ok(await page.locator('#hint-all').isHidden());
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#paused-banner').isHidden());
  await activate(arrival);
  await activate(namedButton(page, 'Close'));
  const scheduled = page.locator('.strip-group .strip[data-queued="true"]');
  assert.ok(await scheduled.count());
  assert.ok(await scheduled.first().isHidden());
  await activate(page.getByRole('button', { name: /^Show upcoming/ }));
  assert.ok(await scheduled.first().isVisible());
  assert.ok(await scheduled.first().isDisabled());
  assert.equal(await page.locator('.strip-mark, .strip-footer').count(), 0);
  assert.deepEqual(await layout(), initial);
  await activate(page.getByRole('button', { name: /^Hide upcoming/ }));
  assert.ok(await scheduled.first().isHidden());
  await activate(arrival);
  await menu.getByText(/UAL 1243/).waitFor();
  assert.equal(await namedButton(page, 'Inspect 3D').count(), 0);
  assert.deepEqual(
    await layout(),
    initial,
    'strip controls must float above the workstation',
  );
  if (!mobile) {
    const initialSize = page.viewportSize()!;
    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
    ]) {
      await page.setViewportSize({ width, height });
      await arrival.click({ trial: true });
      await namedButton(page, 'Clear to land').click({ trial: true });
      await namedButton(page, 'Close').click({ trial: true });
    }
    await page.setViewportSize(initialSize);
  }
  await activate(namedButton(page, 'Close'));
  assert.ok(
    await arrival.locator('.strip-state[data-state="FIN"]').isVisible(),
  );
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await arrival.getAttribute('aria-pressed'), 'false');
  await activate(arrival);
  await menu.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#paused-banner').isHidden());
  await activate(arrival);
  await menu.waitFor();
  // Chromium can redirect a tap on the traffic count to the nearby Go around button.
  await activate(page.locator(mobile ? '#viewport' : '#trafficcount'));
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await arrival.getAttribute('aria-pressed'), 'true');
  assert.equal(
    await arrival.locator('.strip-state').getAttribute('data-state'),
    'FIN',
    'Dismissing the menu must leave the arrival on final',
  );
  assert.deepEqual(await layout(), initial);
}

export async function fullDay(
  browser: Browser,
  url: string,
  options: BrowserContextOptions,
) {
  const mobile = options.isMobile ?? false;
  const { page, errors } = await openGame(browser, url, options, true);
  try {
    assert.equal(await page.locator('#setup-airport-code').innerText(), 'SFO');
    assert.equal(
      await page.locator('#setup-airport-name').innerText(),
      'San Francisco International',
    );
    const presets = page.getByRole('tabpanel', { name: 'Scenarios' });
    const brief = page.locator('#missionbrief');
    assert.match(
      await presets.locator('[aria-pressed=true]').innerText(),
      /Afternoon operations/,
    );
    assert.match(
      (await brief.textContent()) ?? '',
      /13:30–14:00 PDT · 22 recorded movements/,
    );
    assert.equal(
      await namedButton(page, 'Afternoon operations').getAttribute(
        'aria-pressed',
      ),
      'true',
    );
    assert(await page.locator('#shift-start-time').isHidden());
    assert(await page.locator('#radio-mode').isHidden());
    assert.equal(await presets.getByRole('button').count(), 5);
    await page
      .getByRole('tab', { name: 'Scenarios', exact: true })
      .press('ArrowRight');
    assert(await page.locator('#weather').isVisible());
    assert.equal(await page.locator('#duration-choice').inputValue(), '30');
    const traffic = page.getByRole('group', {
      name: 'Recorded traffic by half hour',
    });
    const opening = traffic.getByRole('button', { name: /^17:00–17:30/ });
    if (mobile) await opening.tap();
    else await opening.click();
    const startTime = page.locator('#shift-start-time');
    const duration = page.locator('#shift-duration');
    assert.equal(await startTime.inputValue(), '17:00');
    assert.equal(await duration.inputValue(), '30');
    if (!mobile) {
      const from = await opening.boundingBox();
      const earlier = await traffic
        .getByRole('button', { name: /^16:00–16:30/ })
        .boundingBox();
      assert(from && earlier);
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        earlier.x + earlier.width / 2,
        earlier.y + earlier.height + 3,
        { steps: 5 },
      );
      assert.equal(await startTime.inputValue(), '16:00');
      assert.equal(await duration.inputValue(), '90');
      assert.equal(
        await traffic.getByRole('button', { pressed: true }).count(),
        3,
      );
      await page.mouse.up();
      assert.match((await brief.textContent()) ?? '', /16:00–17:30 PDT/);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Space');
      assert.equal(await startTime.inputValue(), '17:30');
      assert.equal(await duration.inputValue(), '30');
    }
    await page.getByRole('tab', { name: 'Scenarios', exact: true }).click();
    const morning = namedButton(page, 'Early morning');
    assert.match(await morning.innerText(), /11 flights/);
    await morning.click();
    assert.match(
      (await brief.textContent()) ?? '',
      /06:30–07:00 PDT · 11 recorded movements/,
    );
    const rush = namedButton(page, 'Morning rush');
    assert.match(await rush.innerText(), /47 flights/);
    await rush.click();
    assert.match(
      (await brief.textContent()) ?? '',
      /10:30–11:00 PDT · 47 recorded movements/,
    );
    if (!mobile) {
      await openSettings(page);
      await page.getByLabel('Weather').selectOption('rain');
      await page.locator('#airport-sound').uncheck();
    }
    await chooseWindow(page, '17:00', 5);
    assert.match((await brief.textContent()) ?? '', /17:00–17:05 PDT/);
    assert(await page.locator('#shift-scenarios').isHidden());
    assert.equal(
      await page.locator('#weather').inputValue(),
      mobile ? 'fair' : 'rain',
    );
    await page
      .getByRole('tab', { name: 'Custom', exact: true })
      .press('ArrowLeft');
    assert.equal(await rush.getAttribute('aria-pressed'), 'true');
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    assert.equal(await startTime.inputValue(), '17:00');
    assert.equal(await duration.inputValue(), '5');
    if (!mobile) {
      await page.clock.pauseAt(
        new Date((await page.evaluate(() => Date.now())) + 1000),
      );
    }
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });

    assert.match(await page.locator('#viewclock').innerText(), /^16:56:/);
    assert.equal(
      (await page.locator('#shiftlabel').textContent()) ?? '',
      'SFO · FULL DAY',
    );
    await checkPauseMenu(page, mobile);
    const arrival = strip(page, 'UAL1243');
    await advanceToCheckIn(page, 'sfoSchedule@1020+5', 'UAL1243', 8);
    await arrival.getByText('FIN', { exact: true }).waitFor();
    assert.equal(
      await arrival.locator('.strip-state').getAttribute('data-pending'),
      'true',
    );
    assert.equal(
      (await arrival.locator('.strip-runway small').textContent()) ?? '',
      'G9',
    );
    assert.match(
      (await arrival.getAttribute('aria-label')) ?? '',
      /Recorded gate G9/,
    );
    if (mobile) {
      const air = page.locator('#air-radar'),
        surface = page.locator('#radar');
      assert((await air.isVisible()) && (await surface.isHidden()));
      for (const group of await page
        .locator('.strip-group:has(.strip[data-queued="false"])')
        .all()) {
        assert(
          await group.evaluate((el) => el.clientHeight >= 60),
          'Each strip column must have space for a full strip and its heading',
        );
      }
      await page.locator('#surface-tab').tap();
      assert((await surface.isVisible()) && (await air.isHidden()));
      await namedButton(page, '28s').tap();
      await page.clock.runFor(64);
      assert.equal(await page.locator('#finals').count(), 0);
      await page.locator('#air-tab').tap();
      assert((await air.isVisible()) && (await surface.isHidden()));
      await page.locator('#surface-tab').tap();
      assert.equal(
        await namedButton(page, '28s').getAttribute('aria-pressed'),
        'true',
      );
      await page.locator('#air-tab').tap();
    }
    await checkWorkstationOverlays(page, arrival, mobile);
    const clearance = namedButton(page, 'Clear to land');
    if (mobile) {
      await arrival.tap();
      await clearance.tap();
    } else {
      await arrival.click();
      await clearance.click();
    }
    await arrival.getByText('LAND', { exact: true }).waitFor();
    assert.ok(await page.locator('#flight-actions').isHidden());
    if (!mobile) {
      assert.match(
        await page.locator('.visibility').innerText(),
        /^MVFR · [345] SM$/,
      );
      assert(await page.locator('#rain-glass').isVisible());
      const logToggle = page.locator('#log-toggle');
      const logPanel = page.locator('.radio #communications');
      await logPanel.waitFor({ state: 'hidden' });
      await logToggle.click();
      await logPanel.waitFor();
      assert.equal(await logToggle.getAttribute('aria-expanded'), 'true');
      await logPanel
        .getByText(/OpenAI radio unavailable \(missing_key\)/)
        .waitFor();
      assert.match(await page.locator('#log').innerText(), /cleared to land/i);
      await logToggle.press('Space');
      assert.equal(await logToggle.getAttribute('aria-expanded'), 'false');
      await logPanel.waitFor({ state: 'hidden' });
      await page.locator('#pause').click();
      await page.locator('#paused-banner').waitFor();
      const clock = await page.locator('#viewclock').innerText();
      await page.clock.runFor(1_100);
      assert.equal(await page.locator('#viewclock').innerText(), clock);
      await page.locator('#resume').click();
      await advanceShift(page, 1_100);
      await page.waitForFunction(
        (time) => document.querySelector('#viewclock')!.textContent !== time,
        clock,
      );
      await page.locator('#help').click();
      await page.locator('#guide[open]').waitFor();
      assert.ok(await page.locator('#paused-banner').isHidden());
      const guide = page.locator('#guide');
      await guide.getByText('What to say', { exact: true }).click();
      assert.ok(await guide.getByText('Unsafe landing').isVisible());
      await guide.getByText('Views & shortcuts', { exact: true }).click();
      assert.ok(await guide.getByText('Unsafe landing').isHidden());
      assert.ok(await guide.getByText('Reset radar').isVisible());
      assert.equal(await page.locator('#guide-sound').isChecked(), false);
      await page.locator('#guide-sound').check();
      assert(await page.locator('#airport-sound').isChecked());
      await page.locator('#guide .close').click();
      await page.locator('#paused-banner').waitFor({ state: 'hidden' });
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS Scenarios, custom window, and clearing a recorded arrival.',
    );
  } finally {
    await page.close();
  }
}
