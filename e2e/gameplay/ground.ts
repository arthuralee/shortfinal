import assert from 'node:assert/strict';
import { type Browser, type Page } from 'playwright';
import { session } from '../../src/session/registry.ts';
import { practice } from '../../src/airports/sfo/scenarios/practice.scenario.ts';
import { radarProjection } from '../../src/render/view-math.ts';
import { surfaceMap } from '../../src/render/surface-radar.ts';
import { surfaceInk } from '../../src/render/surface-chart.ts';
import { setScenery } from '../../src/render/scenery.ts';
import sfoScenery from '../../src/airports/sfo/scenery/index.ts';
import {
  strip,
  namedButton,
  openGame,
  chooseWindow,
  openSettings,
  seedShift,
  advanceShift,
} from '../helpers/game.ts';

async function taxiwayCoverage(page: Page) {
  await page.clock.runFor(64);
  return page.locator('#radar').evaluate(
    (canvas: HTMLCanvasElement, color) => {
      const { width, height } = canvas;
      const { data } = canvas
        .getContext('2d')!
        .getImageData(0, 0, width, height);
      let pavement = 0;
      for (let i = 0; i < data.length; i += 4) {
        const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        if (rgb === color) pavement++;
      }
      return pavement / (width * height);
    },
    Number.parseInt(surfaceInk.taxiway.slice(1), 16),
  );
}

async function selectRadarDeparture(page: Page, touch: boolean) {
  const scope = page.locator('#radar');
  const tower = session('sfoSchedule@630+1');
  const plane = Object.values(tower.fresh('ground').planes).find(
    (p) => p.flight === 'UAL573',
  );
  assert(plane);
  setScenery(tower.mission.airport, sfoScenery);
  const { bounds } = surfaceMap(tower.mission.airport);
  const [w, h] = await scope.evaluate((el) => [
    el.clientWidth,
    el.clientHeight,
  ]);
  const [x, y] = radarProjection(w, h, bounds).project(plane.x, plane.z);
  const position = { x, y };
  if (touch) await scope.tap({ position });
  else await scope.click({ position });
  const selected = strip(page, 'UAL573');
  assert.equal(await selected.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('#flight-actions').isHidden());
  await scope.click({ position: { x: 15, y: 15 } });
  assert.equal(await selected.getAttribute('aria-pressed'), 'false');
}

export async function eveningTaxi(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1440, height: 900 } },
    true,
  );
  try {
    await chooseWindow(page, '20:00', 1);
    await seedShift(page, 1);
    await page.getByRole('radio', { name: 'Ground', exact: true }).check();
    await openSettings(page);
    await page.locator('#radio-mode').selectOption('text');
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await namedButton(page, '8×').click();
    await advanceShift(page, 9_000);
    await strip(page, 'UAL2409').click();
    const via = (route: string) =>
      namedButton(
        page,
        'Taxi to runway 01L via ' + route + ' No runway crossings',
      );
    await via('A M').hover();
    await via('B').hover();
    assert.equal(await page.locator('.taxi-crossings').count(), 3);
    await via('B').click();
    assert.match(
      (await page.locator('#log').textContent()) ?? '',
      /via Bravo/i,
    );
    assert.deepEqual(errors, []);
    console.log('PASS United 2409 Alpha Mike and Bravo choices from F11.');
  } finally {
    await page.close();
  }
}

export async function departureEntryChoice(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1440, height: 900 } },
    true,
  );
  try {
    await namedButton(page, 'Practice').click();
    await page
      .getByRole('radio', { name: 'Tower + Ground', exact: true })
      .check();
    await openSettings(page);
    await page.locator('#radio-mode').selectOption('text');
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await namedButton(page, '8×').click();
    await advanceShift(page, 5000);
    await namedButton(page, '8×').click();
    const flight = strip(page, 'UAL234');
    await flight.click();
    const choices = page.locator('#commands button');
    assert.match(await choices.first().innerText(), /Entry C\b/i);
    const charlie = choices.filter({ hasText: /Y A L F C/ });
    const intersection = choices.filter({ hasText: /Y A L F F2/ });
    const surface = page.locator('#radar');
    setScenery(practice.airport, sfoScenery);
    const { bounds } = surfaceMap(practice.airport);
    const [w, h] = await surface.evaluate((el) => [
      el.clientWidth,
      el.clientHeight,
    ]);
    const { project } = radarProjection(w, h, bounds);
    const holds = ['C', 'F2'].map((entry) => {
      const [x, z] = session(practice.id)
        .previewTaxi('UNITED 234', 'Y A L F ' + entry)!
        .taxi.at(-1)!;
      return project(x, z);
    });
    async function checkMarker(index: number) {
      await page.clock.runFor(64);
      const marked = await surface.evaluate(
        (canvas: HTMLCanvasElement, points) => {
          const ctx = canvas.getContext('2d')!;
          return points.map(([x, y]) => {
            const px = Math.round((x * canvas.width) / canvas.clientWidth);
            const py = Math.round((y * canvas.height) / canvas.clientHeight);
            const { data } = ctx.getImageData(px - 7, py - 7, 15, 15);
            let yellow = 0;
            for (let i = 0; i < data.length; i += 4)
              if (data[i] > 245 && data[i + 1] > 205 && data[i + 2] < 115)
                yellow++;
            return yellow;
          });
        },
        holds,
      );
      assert.ok(
        marked[index] > 20 && marked[index] > marked[1 - index],
        'Destination marker at entry ' + index,
      );
    }
    await charlie.hover();
    await checkMarker(0);
    await intersection.hover();
    await checkMarker(1);
    await intersection.click();
    await checkMarker(1);
    assert.ok(await page.locator('#flight-actions').isHidden());
    await flight.click();
    assert.match(
      await page.locator('#selectedlabel').innerText(),
      /28L at F2/i,
    );
    assert.match(
      (await page.locator('#log').textContent()) ?? '',
      /Via Yankee Alfa Lima Foxtrot Foxtrot two for runway two eight left, United two thirty four/i,
    );
    await page.getByText('Monitor tower passing', { exact: true }).click();
    await namedButton(page, 'Monitor tower passing H').click();
    const log = page.locator('#log');
    assert.match(
      (await log.textContent()) ?? '',
      /monitoring tower passing taxiway hotel/i,
    );
    assert.doesNotMatch(
      (await log.textContent()) ?? '',
      /monitoring tower passing taxiway H\./i,
    );
    await namedButton(page, '8×').click();
    await advanceShift(page, 2000);
    assert.match(
      (await log.textContent()) ?? '',
      /monitoring tower passing taxiway H\./i,
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS 28L offers Charlie by default, previews F2 and retains the selected entry.',
    );
  } finally {
    await page.close();
  }
}

export async function groundPositions(browser: Browser, url: string) {
  for (const role of ['ground', 'combined']) {
    const { page, errors } = await openGame(
      browser,
      url,
      { viewport: { width: 1440, height: 900 }, hasTouch: role === 'combined' },
      true,
    );
    try {
      await chooseWindow(page, '10:30', 1);
      await seedShift(page, role === 'ground' ? 24 : 1);
      await page.locator(`#shift-role [value="${role}"]`).check();
      await openSettings(page);
      await page.locator('#radio-mode').selectOption('text');
      await page.locator('#start').click();
      await page.locator('#startscreen').waitFor({ state: 'hidden' });
      const surface = page.locator('#radar');
      const air = page.locator('#air-radar');
      assert((await air.isVisible()) && (await surface.isVisible()));
      const before = await surface.boundingBox();
      await namedButton(page, 'Expand').click();
      const after = await surface.boundingBox();
      assert(
        before &&
          after &&
          after.height > before.height * 1.5 &&
          after.width > before.width,
      );
      assert(await air.isVisible());
      for (const tools of await page.locator('.scope-tools').all())
        assert(await tools.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await namedButton(page, 'Restore').click();
      const fit = await taxiwayCoverage(page);
      await namedButton(page, '01s').click();
      assert.ok((await taxiwayCoverage(page)) > fit * 1.3);
      await namedButton(page, 'Reset surface radar').click();
      await namedButton(page, 'Wide').click();
      assert.ok(Math.abs((await taxiwayCoverage(page)) - fit) < 0.005);
      assert.ok(fit > 0.01, 'surface radar must show the taxiway network');
      await namedButton(page, 'Zoom surface radar in').click();
      assert.ok((await taxiwayCoverage(page)) > fit * 1.3);
      await namedButton(page, 'Reset surface radar').click();
      assert.ok(Math.abs((await taxiwayCoverage(page)) - fit) < 0.005);
      await selectRadarDeparture(page, role === 'combined');
      const frequency = page.locator('#radio-frequency');
      assert.equal(await frequency.isVisible(), role === 'combined');
      assert.match(
        await page.locator('.frequency-box strong').innerText(),
        /121[.]800/,
      );
      await strip(page, 'UAL573').click();
      await advanceShift(page, 40_000);
      const taxi = namedButton(
        page,
        'Taxi to runway 28R via A F C Crossings · 01L / 01R / 28L',
      );
      if (role === 'ground') {
        const crew = strip(page, 'UAL573');
        await crew
          .getByText('Waiting for final weights', { exact: true })
          .waitFor();
        assert.equal(await taxi.count(), 0);
        assert.match(
          (await page.locator('#log').textContent()) ?? '',
          /waiting for final weights/i,
        );
        await advanceShift(page, 26_000);
        await crew.getByText('Requests taxi', { exact: true }).waitFor();
        assert.equal(
          await crew.getByText('Waiting for final weights').count(),
          0,
        );
      }
      await taxi.waitFor();
      assert.equal(await page.locator('.taxi-crossings').count(), 3);
      await namedButton(
        page,
        'Taxi to runway 28R via A L F C Crossings · 28L',
      ).hover();
      await taxi.hover();
      if (role === 'combined') {
        assert.equal(await frequency.inputValue(), 'both');
        await namedButton(page, 'Close').click();
        await frequency.selectOption('tower');
        await strip(page, 'UAL573').click();
        assert.equal(await taxi.count(), 0);
        await namedButton(page, 'Close').click();
        await frequency.selectOption('ground');
        await strip(page, 'UAL573').click();
      }
      await taxi.click();
      assert.ok(await page.locator('#flight-actions').isHidden());
      await strip(page, 'UAL573').click();
      if (role === 'combined') {
        await page.getByText('Revise taxi route', { exact: true }).click();
        await namedButton(
          page,
          'Revise taxi via L F C Crossings · 28L',
        ).hover();
        await page.getByText('Hold short of taxiway', { exact: true }).click();
        await namedButton(page, 'Hold short of K').click();
      } else await namedButton(page, 'Hold position').click();
      await strip(page, 'UAL573').click();
      await namedButton(page, 'Resume taxi').click();
      await namedButton(page, '8×').click();
      await advanceShift(page, 125_000 / 8);
      await strip(page, 'UAL573').click();
      assert.equal(await namedButton(page, 'Cross runway 01L').count(), 0);
      await namedButton(
        page,
        role === 'combined' ? 'Monitor tower' : 'Contact tower',
      ).click();
      if (role === 'combined') {
        await frequency.selectOption('both');
        await strip(page, 'UAL573').click();
        await namedButton(page, 'Cross runway 01L').click();
        await advanceShift(page, 22_000 / 8);
        await strip(page, 'UAL573').click();
        await namedButton(page, 'Contact ground').click();
      }
      await advanceShift(page, 42_000 / 8);
      await strip(page, 'UAL573').click();
      await namedButton(page, 'Contact tower').waitFor();
      await namedButton(page, 'Monitor tower').waitFor();
      assert.deepEqual(errors, []);
      console.log(
        'PASS ' +
          role +
          ' taxi, hold, resume, active crossing and return to Ground.',
      );
    } finally {
      await page.close();
    }
  }
}
