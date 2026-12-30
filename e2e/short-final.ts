import { exerciseOverlap } from './radio-overlap.ts';
import { checkMobileRadars } from './radar-controls.ts';
import { decodeRoster } from '../src/radio/transcription-roster.ts';
import { practiceClearances } from './fixtures/practice-clearances.ts';
import { exerciseLiveMic, exerciseMicPermission } from './live-mic.ts';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { launchPreview } from './preview.ts';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  chromium,
  devices,
  type Browser,
  type Locator,
  type Page,
} from 'playwright';
import { wav } from '../src/server/voice.ts';
import { session } from '../src/session/registry.ts';
import { practice } from '../src/airports/sfo/scenarios/practice.scenario.ts';
import { radarProjection } from '../src/render/view-math.ts';
import { surfaceMap } from '../src/render/surface-radar.ts';
import { surfaceInk } from '../src/render/surface-chart.ts';
import { setScenery } from '../src/render/scenery.ts';
import sfoScenery from '../src/airports/sfo/scenery/index.ts';
import { performanceFor } from '../src/aircraft/performance.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const smoke = process.argv.includes('--smoke');
const liveRadio = process.argv.includes('--live-radio');
const radioLeadInMs = 4_000;
// The reference recording lasts 4.12 s. Release promptly after speech so
// predictions cannot hide behind two seconds of artificial trailing silence.
const radioHoldMs = radioLeadInMs + 4_350;

const strip = (page, callsign) =>
  page.locator('#strips .strip').filter({ hasText: callsign });
const namedButton = (page, name) =>
  page.getByRole('button', { name, exact: true });
const singaporeCheckIn = /Tower, Singapore thirty two, visual two eight left\./;

async function openGame(browser, url, options, testClock = false) {
  const page = await browser.newPage(options);
  if (testClock) {
    await page.clock.install();
    // On software WebGL a running virtual clock can queue new draws faster
    // than the GPU finishes them. Drive the scene one frame at a time.
    if (!smoke && !liveRadio)
      await page.clock.pauseAt(new Date(Date.now() + 1000));
  }
  const errors = [];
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

async function openSetupDetails(
  page: Page,
  id: 'custom-window' | 'shift-settings',
) {
  const details = page.locator('#' + id);
  if ((await details.getAttribute('open')) === null)
    await details.locator('summary').click();
}

async function chooseWindow(page: Page, start: string, minutes: number) {
  await openSetupDetails(page, 'custom-window');
  await page.locator('#shift-start-time').fill(start);
  await page.locator('#shift-duration').fill(String(minutes));
}

// Run normal simulation frames without tying time to software WebGL throughput.
async function advanceShift(page, milliseconds: number) {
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

async function advanceToCheckIn(page, scenario: string, flight: string) {
  const arrival = session(scenario)
    .fresh()
    .schedule.find((row) => row.flight === flight);
  assert(arrival?.arrival);
  await advanceShift(page, Math.ceil((arrival.due + 2) * 1000));
}

async function advanceToButton(page, name: string, seconds = 420) {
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

async function presetCheckIns(browser, url) {
  const pcm = new Uint8Array(4800);
  const body = Buffer.from(wav([pcm], pcm.byteLength));
  for (const label of ['Easy', 'Medium', 'Hard']) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      await page.clock.install();
      await page.route('**/api/radio/status', (route) =>
        route.fulfill({ json: { enabled: true } }),
      );
      const calls = [];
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
    'PASS Easy, Medium, and Hard send the first check-in within five seconds.',
  );
}

async function lateGoAround(browser, url) {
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
    await checkMobileRadars(page);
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

async function practiceCrossing(browser, url) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1280, height: 720 } },
    true,
  );
  try {
    const start = page.locator('#start');
    const scenarios = page.getByRole('group', { name: 'Scenario' });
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
    await page.locator('#custom-window summary').click();
    await namedButton(page, 'Next traffic').click();
    assert(await page.locator('#shift-start-time').isVisible());
    const next = await page.locator('#shift-start-time').inputValue();
    assert.notEqual(next, '02:00');
    await page.locator('#start:enabled').waitFor();
    await practice.click();
    assert(await page.locator('#shift-window').isHidden());
    await namedButton(page, 'SFO · Full Day').click();
    assert.equal(await page.locator('#shift-start-time').inputValue(), next);
    await practice.click();
    await start.click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#strips .strip').count(), 4);
    const arrival = strip(page, 'SIA32');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    await advanceShift(page, 62_000);
    await arrival.click();
    const menu = page.locator('#commands summary');
    await menu.click();
    await namedButton(
      page,
      'Exit at Tango, cross runway 28L, contact ground',
    ).waitFor();
    assert((await page.locator('#strips').boundingBox()).height >= 55);
    await menu.click();
    await namedButton(page, 'Exit at Tango').click();
    assert.match(
      await page.locator('#log').textContent(),
      /Tango, Singapore thirty two\./i,
    );
    await advanceShift(page, 52_000);
    await arrival.click();
    await namedButton(page, 'Contact ground').click();
    await arrival.click();
    await page
      .getByText('With Ground · Will return to Tower for runway 28L')
      .waitFor();
    await strip(page, 'UAL876').click();
    await advanceShift(page, 25_000);
    assert.match(
      await page.locator('#log').textContent(),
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
    await arrival.click();
    assert.equal(await page.locator('#moves').innerText(), '00');
    await namedButton(page, 'Cross runway 28L').click();
    await arrival.getByText('XING', { exact: true }).waitFor();
    assert.equal(await arrival.locator('.strip-request').count(), 0);
    await advanceShift(page, 20_000);
    await arrival.click();
    await namedButton(page, 'Contact ground').click();
    await advanceShift(page, 25_000);
    assert.equal(await arrival.count(), 0);
    assert.equal(await page.locator('#moves').innerText(), '00');
    await namedButton(page, '8×').click();
    await advanceShift(page, 310_000 / 8);
    assert.equal(await page.locator('#moves').innerText(), '01');
    assert.deepEqual(errors, []);
    console.log(
      'PASS empty window recovery, scenario selection, named exit, and a pilot returning to Tower for 28L after an early handoff.',
    );
  } finally {
    await page.close();
  }
}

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

async function eveningTaxi(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1440, height: 900 } },
    true,
  );
  try {
    await chooseWindow(page, '20:00', 1);
    await page.getByRole('radio', { name: 'Ground', exact: true }).check();
    await openSetupDetails(page, 'shift-settings');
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

async function departureEntryChoice(browser: Browser, url: string) {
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
    await openSetupDetails(page, 'shift-settings');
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
      /Foxtrot Foxtrot two, United/i,
    );
    assert.deepEqual(errors, []);
    console.log(
      'PASS 28L offers Charlie by default, previews F2 and retains the selected entry.',
    );
  } finally {
    await page.close();
  }
}

async function groundPositions(browser: Browser, url: string) {
  for (const role of ['ground', 'combined']) {
    const { page, errors } = await openGame(
      browser,
      url,
      { viewport: { width: 1440, height: 900 }, hasTouch: role === 'combined' },
      true,
    );
    try {
      await chooseWindow(page, '10:30', 1);
      await page.locator(`#shift-role [value="${role}"]`).check();
      await openSetupDetails(page, 'shift-settings');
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

async function sessionChoices(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
    true,
  );
  try {
    const select = page.locator('#session-type');
    await select.selectOption('continuous');
    await openSetupDetails(page, 'custom-window');
    assert(!(await page.locator('#shift-duration').isVisible()));
    await page.locator('#shift-start-time').fill('23:59');
    await openSetupDetails(page, 'shift-settings');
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
    await select.selectOption('assignment-ramp-release');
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

async function quietTimeControls(browser: Browser, url: string) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
    true,
  );
  try {
    await chooseWindow(page, '13:33', 1);
    await openSetupDetails(page, 'shift-settings');
    await page.locator('#radio-mode').selectOption('text');
    await page.locator('#scoring').check();
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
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

async function departureCrossing(browser, url) {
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
      assert.equal(await cell.textContent(), '28RF11');
      const crossing = departure.locator('.strip-clearance-runway');
      assert.equal(await crossing.textContent(), runway);
      assert.equal(await namedButton(page, 'Clear for takeoff').count(), 0);
      await cross.click();
      await departure.getByText('XING', { exact: true }).waitFor();
      assert.equal(await cell.textContent(), '28RF11');
      assert.equal(await crossing.textContent(), runway);
      if (runway !== '28L') await departure.click();
    }
    await advanceShift(page, 65_000);
    await departure.getByText('HOLD', { exact: true }).waitFor();
    assert.equal(
      await departure.locator('.strip-runway').textContent(),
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

async function unsafeLanding(browser, url) {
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

async function clickRadio(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.clock.install();
  let startTower: () => void, startPilot: () => void;
  const tower = new Promise<void>((resolve) => (startTower = resolve));
  const pilot = new Promise<void>((resolve) => (startPilot = resolve));
  const samples = new Int16Array(48_000);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Math.round(4000 * Math.sin((2 * Math.PI * 440 * i) / 24_000));
  const pcm = new Uint8Array(samples.buffer);
  const body = Buffer.from(wav([pcm], pcm.byteLength));
  await page.route('**/api/radio/status', (route) =>
    route.fulfill({ json: { enabled: true } }),
  );
  await page.route('**/api/radio/readback', async (route) => {
    const cue = route.request().postDataJSON();
    if (cue.station === 'tower') await tower;
    else if (cue.radio === 'land') await pilot;
    await route.fulfill({ contentType: 'audio/wav', body });
  });
  try {
    await page.goto(url);
    await chooseWindow(page, '09:12', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceToCheckIn(page, 'sfoSchedule@552+1', 'SIA32');
    const caption = page.locator('#caption');
    const log = page.locator('#log');
    await log.getByText(singaporeCheckIn).waitFor();
    await caption.waitFor({ state: 'hidden' });

    const arrival = strip(page, 'SIA32');
    await arrival.click();
    await namedButton(page, 'Clear to land').click();
    const cleared = arrival.getByText('LAND', { exact: true });
    assert.equal(await cleared.count(), 0);
    assert.equal(await caption.isVisible(), false);
    assert.equal(await log.getByText(/cleared to land/i).count(), 0);

    startTower();
    await caption
      .filter({ hasText: 'TOWER' })
      .getByText(/cleared to land/i)
      .waitFor();
    assert.equal(
      await log
        .locator('.tx')
        .getByText(/cleared to land/i)
        .count(),
      1,
    );
    assert.equal(await log.locator('.clearance').count(), 0);
    await caption.waitFor({ state: 'hidden' });
    assert.equal(await log.locator('.clearance').count(), 0);

    assert.equal(
      await cleared.count(),
      0,
      'Controller playback cannot release a clearance',
    );
    startPilot();
    await caption
      .filter({ hasText: 'SIA 32' })
      .getByText(/cleared to land/i)
      .waitFor();
    assert.equal(
      await log
        .locator('.clearance')
        .getByText(/cleared to land/i)
        .count(),
      1,
    );
    assert.equal(await cleared.count(), 0, 'Pilot is still speaking');
    await page.locator('#audio').click();
    await caption.waitFor({ state: 'hidden', timeout: 500 });
    await cleared.waitFor();
    console.log(
      'PASS click radio captions and log follow tower and pilot playback.',
    );
  } finally {
    startTower();
    startPilot();
    await page.close();
  }
}

async function downloadLog(page: Page, parent: Locator, touch = false) {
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

async function finishPracticeWithClicks(page: Page) {
  await namedButton(page, '8×').click();
  for (const [seconds, callsign, clearance] of practiceClearances) {
    if (seconds) await advanceShift(page, (seconds * 1000) / 8);
    await strip(page, callsign).click();
    if (clearance.startsWith('Exit at'))
      await page.locator('#commands summary').click();
    const command = namedButton(page, clearance);
    assert(await command.isVisible(), `${callsign} can ${clearance}`);
    await command.click();
    assert.ok(await page.locator('#flight-actions').isHidden(), clearance);
    if (clearance.startsWith('Exit at')) {
      const expected =
        callsign === 'SIA32'
          ? /Tango, cross two eight left, over to ground, Singapore/i
          : /Delta, cross two eight left, over to ground, United/i;
      await page.locator('#log .clearance').getByText(expected).waitFor();
    }
  }
  await advanceShift(page, 500);
  const debrief = page.locator('#debrief[open]');
  await debrief.getByText('Frequency closed', { exact: true }).waitFor();
  await debrief.getByText(/4 movements completed · 0 conflicts/).waitFor();
  const exported = await downloadLog(page, debrief);
  assert.match(exported, /sfoPacific/);
  assert.match(exported, /4 movements · 0 conflicts/);
  assert.match(exported, /cleared to land, Singapore/i);
  assert.match(exported, /contact NorCal Departure/i);
  const stats = debrief.locator('#radio-stats');
  await stats.locator('summary').click();
  await stats.getByText('Accepted commands', { exact: true }).waitFor();
  const history = debrief.locator('#radio-history');
  await history.locator('summary').click();
  await history
    .locator('.tx')
    .getByText(/cleared to land.*Singapore|Singapore.*cleared to land/i)
    .waitFor();
  await history
    .locator('.clearance')
    .getByText(/cleared to land, Singapore/i)
    .waitFor();
}

async function practiceRadioFallbacks(browser: Browser, url: string) {
  const pcm = new Uint8Array(4_800);
  const audio = Buffer.from(wav([pcm], pcm.byteLength));
  for (const fixture of [
    'unavailable',
    'provider failure',
    'muted',
    'text',
    'pilot',
    'budget exhausted',
  ] as const) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    const requests: { path: string; station?: string; radio?: string }[] = [];
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(8_000);
    try {
      const complete =
        fixture === 'unavailable' || fixture === 'provider failure';
      if (complete) {
        await page.clock.install();
        await page.clock.pauseAt(new Date(Date.now() + 1_000));
      }
      await page.route('**/api/radio/*', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/radio/status')
          return route.fulfill({
            json: { enabled: fixture !== 'unavailable' },
          });
        const cue =
          path === '/api/radio/readback' && route.request().postDataJSON();
        requests.push({ path, station: cue?.station, radio: cue?.radio });
        if (fixture === 'provider failure')
          return route.fulfill({
            status: 502,
            json: { code: 'provider_connection_failed' },
          });
        if (fixture === 'budget exhausted')
          return route.fulfill({
            status: 429,
            json: { code: 'radio_budget_exhausted' },
          });
        return route.fulfill({ contentType: 'audio/wav', body: audio });
      });
      await page.goto(url);
      if (complete) {
        // Each frame still advances the simulation, even at a lower render rate.
        await page.evaluate(() => {
          window.requestAnimationFrame = (callback) =>
            window.setTimeout(() => callback(performance.now()), 100);
          window.cancelAnimationFrame = window.clearTimeout;
        });
      }
      await namedButton(page, 'Practice').click();
      if (fixture === 'pilot' || fixture === 'text') {
        await openSetupDetails(page, 'shift-settings');
        await page.locator('#radio-mode').selectOption(fixture);
      }
      await page.locator('#start').click();
      await page.locator('#startscreen').waitFor({ state: 'hidden' });
      await page.locator('#log-toggle').click();
      const log = page.locator('#log');
      const tx = (line: RegExp) => log.locator('.tx').getByText(line);
      const readback = (line: RegExp) =>
        log.locator('.clearance').getByText(line);
      await log
        .getByText(/Tower, Singapore thirty two, visual for two eight right\./)
        .waitFor();
      if (fixture === 'muted') await page.locator('#audio').click();
      const beforeClearance = requests.length;
      const arrival = strip(page, 'SIA32');
      await arrival.click();
      await namedButton(page, 'Clear to land').click();
      await tx(/cleared to land/i).waitFor();
      await readback(/cleared to land/i).waitFor();
      if (complete) await page.clock.runFor(100);
      await arrival.getByText('LAND', { exact: true }).waitFor();

      if (complete) await finishPracticeWithClicks(page);
      if (fixture === 'unavailable' || fixture === 'text')
        assert.deepEqual(requests, []);
      if (fixture === 'text') assert(await page.locator('#ptt').isDisabled());
      if (fixture === 'provider failure') assert(requests.length > 0);
      if (fixture === 'muted') {
        assert.equal(
          await page.locator('#audio').getAttribute('aria-pressed'),
          'false',
        );
        assert(beforeClearance > 0, 'The initial check-in requested audio');
        assert.equal(requests.length, beforeClearance);
      }
      if (fixture === 'pilot') {
        assert(requests.some(({ radio }) => radio === 'land'));
        assert(
          requests.every(
            ({ path, station }) =>
              path === '/api/radio/readback' && station !== 'tower',
          ),
        );
      }
      if (fixture === 'budget exhausted') {
        const deniedRequests = requests.length;
        assert(deniedRequests > 0);
        await page
          .locator('#radio-availability')
          .getByText(/Daily radio limit reached/)
          .waitFor();
        assert(await page.locator('#ptt').isDisabled());
        await arrival.click();
        await namedButton(page, 'Go around').click();
        await arrival.getByText('G/A', { exact: true }).waitFor();
        await tx(/go around/i).waitFor();
        await readback(/going around/i).waitFor();
        assert.equal(requests.length, deniedRequests);
      }
      assert.deepEqual(errors, []);
      console.log(`PASS Practice radio with ${fixture}.`);
    } finally {
      await page.close();
    }
  }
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
  if (mobile || smoke) {
    const text = await downloadLog(
      page,
      page.locator('#communications'),
      mobile,
    );
    assert.match(text, /sfoSchedule@1020\+5/);
    assert.match(text, /UAL 1243/);
  }
  assert.deepEqual(
    await layout(),
    initial,
    'opening Log must not resize the workstation',
  );
  await activate(log);
  const menu = page.locator('#flight-actions');
  assert.ok(await menu.isHidden());
  const mark = arrival.locator('..').locator('.strip-mark');
  await activate(mark);
  assert.equal(await mark.getAttribute('aria-pressed'), 'true');
  assert.equal(await arrival.getAttribute('aria-pressed'), 'false');
  await activate(arrival);
  await menu.getByText(/UAL 1243/).waitFor();
  assert.equal(await namedButton(page, 'Inspect 3D').count(), 0);
  assert.deepEqual(
    await layout(),
    initial,
    'strip controls must float above the workstation',
  );
  await activate(namedButton(page, 'Close'));
  assert.ok(
    await arrival.locator('.strip-state[data-state="FIN"]').isVisible(),
  );
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await arrival.getAttribute('aria-pressed'), 'false');
  assert.equal(await mark.getAttribute('aria-pressed'), 'true');
  await activate(mark);
  assert.equal(await mark.getAttribute('aria-pressed'), 'false');
  await activate(arrival);
  await menu.waitFor();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#paused-banner').isHidden());
  await activate(arrival);
  await menu.waitFor();
  await activate(page.locator('#trafficcount'));
  await menu.waitFor({ state: 'hidden' });
  assert.deepEqual(await layout(), initial);
}

async function fullDay(
  browser,
  url,
  options,
  { mobile = false, checkPause = false } = {},
) {
  const { page, errors } = await openGame(browser, url, options, true);
  try {
    assert.equal(await page.locator('#setup-airport-code').innerText(), 'SFO');
    assert.equal(
      await page.locator('#setup-airport-name').innerText(),
      'San Francisco International',
    );
    const presets = page.getByRole('group', { name: 'Traffic presets' });
    const brief = page.locator('#missionbrief');
    assert.match(
      await presets.locator('[aria-pressed=true]').innerText(),
      /Medium/,
    );
    assert.match(
      await brief.textContent(),
      /13:30–14:00 PDT · 22 recorded movements/,
    );
    assert.equal(
      await namedButton(page, 'SFO · Full Day').getAttribute('aria-pressed'),
      'true',
    );
    assert(await page.locator('#shift-start-time').isHidden());
    assert(await page.locator('#radio-mode').isHidden());
    await openSetupDetails(page, 'custom-window');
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
      assert.match(await brief.textContent(), /16:00–17:30 PDT/);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Space');
      assert.equal(await startTime.inputValue(), '17:30');
      assert.equal(await duration.inputValue(), '30');
    }
    await presets.getByRole('button', { name: /Easy.*11 flights/ }).click();
    assert.match(
      await brief.textContent(),
      /06:30–07:00 PDT · 11 recorded movements/,
    );
    await presets.getByRole('button', { name: /Hard.*47 flights/ }).click();
    assert.match(
      await brief.textContent(),
      /10:30–11:00 PDT · 47 recorded movements/,
    );
    if (checkPause) {
      await openSetupDetails(page, 'shift-settings');
      await page.getByLabel('Weather').selectOption('rain');
      await page.locator('#airport-sound').uncheck();
    }
    await chooseWindow(page, '17:00', 5);
    assert.match(await brief.textContent(), /17:00–17:05 PDT/);
    assert.equal(await presets.locator('[aria-pressed=true]').count(), 0);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });

    assert.match(await page.locator('#viewclock').innerText(), /^16:56:/);
    assert.equal(
      await page.locator('#shiftlabel').textContent(),
      'SFO · FULL DAY',
    );
    const arrival = strip(page, 'UAL1243');
    await advanceToCheckIn(page, 'sfoSchedule@1020+5', 'UAL1243');
    await arrival.getByText('FIN', { exact: true }).waitFor();
    assert.equal(
      await arrival.locator('.strip-state').getAttribute('data-pending'),
      'true',
    );
    assert.equal(
      await arrival.locator('.strip-runway small').textContent(),
      'G9',
    );
    assert.match(await arrival.getAttribute('aria-label'), /Recorded gate G9/);
    if (mobile) {
      const air = page.locator('#air-radar'),
        surface = page.locator('#radar');
      assert((await air.isVisible()) && (await surface.isHidden()));
      for (const group of await page
        .locator('.strip-group:has(.strip)')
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
    if (checkPause) {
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
      if (smoke) await page.clock.runFor(1_100);
      else await advanceShift(page, 1_100);
      assert.equal(await page.locator('#viewclock').innerText(), clock);
      await page.locator('#resume').click();
      if (!smoke) await advanceShift(page, 1_100);
      await page.waitForFunction(
        (time) => document.querySelector('#viewclock').textContent !== time,
        clock,
      );
      await page.locator('#help').click();
      await page.locator('#guide[open]').waitFor();
      assert.equal(await page.locator('#guide-sound').isChecked(), false);
      await page.locator('#guide-sound').check();
      assert(await page.locator('#airport-sound').isChecked());
      await page.locator('#guide .close').click();
      await page.locator('#paused-banner').waitFor({ state: 'hidden' });
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS Full Day presets, custom window, and clearing a recorded arrival.',
    );
  } finally {
    await page.close();
  }
}

async function sfo(browser, url) {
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
      resources.includes('/terrain/sfo-airfield-update.webp'),
      'The updated SFO airfield texture must load in the tower view.',
    );
    assert.ok(
      await tower.evaluate(
        (canvas) =>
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

async function workbench(browser, url) {
  const { page, errors } = await openGame(browser, url + '/debug/', {
    viewport: { width: 1280, height: 800 },
  });
  try {
    assert.equal(
      await page.locator('#plan-canvas').getAttribute('aria-label'),
      'SFO airport plan',
    );
    const sources = page.locator('#plan-sources a');
    assert.equal(await sources.count(), 7);
    await sources
      .filter({ hasText: 'Airfield imagery update' })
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
      await page.locator('#scenario-period').textContent(),
      /SFO local/,
    );
    await page.goto(
      url + '/debug/?tab=aircraft&aircraft=b738-scimitar&view=fallback',
    );
    await page.locator('#fallback-view').waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('#aircraft-title').textContent(),
      'B738 · Unpainted',
    );
    assert.equal(await page.locator('#show-atlas').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function radio(browser, url) {
  const { page, errors } = await openGame(
    browser,
    url,
    { viewport: { width: 1280, height: 800 } },
    true,
  );
  const uploads = [];
  let speechModel: string | undefined, wireFormat: string | undefined;
  let readbackTtfbMs: number | undefined;
  let speculative = false;
  page.on('response', (response) => {
    if (
      new URL(response.url()).pathname !== '/api/radio/readback' ||
      !response.ok()
    )
      return;
    if (response.request().postDataJSON()?.radio !== 'land') return;
    const { requestStart, responseStart } = response.request().timing();
    if (requestStart >= 0 && responseStart >= requestStart)
      readbackTtfbMs = Math.round(responseStart - requestStart);
    speechModel = response.headers()['x-radio-voice-model'];
    wireFormat = response.headers()['content-type'];
  });
  const live = process.env.RADIO_LIVE_TRANSCRIPTION !== 'false';
  let pcmFrames = 0,
    commits = 0,
    finals = 0,
    partialBeforeRelease = false,
    released = false;
  let liveFailure: string | undefined;
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/api/radio/live') return;
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') pcmFrames++;
      else if (JSON.parse(payload).type === 'commit') commits++;
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const event = JSON.parse(payload);
      if (event.type === 'partial' && !released) partialBeforeRelease = true;
      if (event.type === 'final') finals++;
      if (event.type === 'error') liveFailure = event.code;
    });
  });
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/radio/transcribe') uploads.push(request);
    if (
      path === '/api/radio/readback' &&
      request.postDataJSON()?.radio === 'land' &&
      finals === 0
    )
      speculative = true;
  });
  try {
    await chooseWindow(page, '09:12', 1);
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceToCheckIn(page, 'sfoSchedule@552+1', 'SIA32');
    await page
      .locator('#log')
      .getByText(singaporeCheckIn)
      .waitFor({ timeout: 15_000 });
    await page.getByText('Hold to transmit', { exact: true }).waitFor();

    await page.keyboard.down('Space');
    await page.getByText('Transmitting', { exact: true }).waitFor();
    // Keep recording through the lead-in and the complete four-second call.
    await delay(radioHoldMs);
    assert.equal(uploads.length, 0, 'No fallback upload before release');
    assert.equal(commits, 0);
    assert.equal(finals, 0);
    if (live) assert(pcmFrames > 0, 'No live microphone frames before release');
    released = true;
    const releaseSent = performance.now();
    await page.keyboard.up('Space');
    const keyUpRoundTripMs = Math.round(performance.now() - releaseSent);

    await strip(page, 'SIA32').getByText('LAND', { exact: true }).waitFor();
    if (live) {
      assert.equal(
        uploads.length,
        0,
        'Unexpected transcription fallback: ' + (liveFailure ?? 'disconnected'),
      );
      assert.equal(commits, 1);
      assert.equal(finals, 1);
      console.log(
        'Realtime microphone frames',
        pcmFrames,
        'partial before release',
        partialBeforeRelease,
      );
    } else {
      assert.equal(uploads.length, 1);
      const transcription = await uploads[0].response();
      assert.equal(transcription?.status(), 200);
      assert.match(
        transcription.headers()['content-type'],
        /text\/event-stream/,
      );
    }
    const timing = page
      .locator('#radio-timing')
      .filter({ hasText: /^Last readback / });
    await timing.waitFor({ state: 'attached', timeout: 25_000 });
    assert.equal(
      speechModel,
      process.env.RADIO_REALTIME_VOICE === 'false'
        ? 'gpt-audio-1.5'
        : 'gpt-realtime-2.1',
    );
    assert.equal(
      wireFormat,
      process.env.RADIO_STREAM_PLAYBACK === 'false' ? 'audio/wav' : 'audio/pcm',
    );
    console.log(
      'Landing readback',
      speechModel,
      wireFormat,
      'requested before live final',
      live && speculative,
    );
    console.log('Browser timing', { keyUpRoundTripMs, readbackTtfbMs });
    const log = await page.locator('#log').innerText();
    assert.match(log, /YOU.+Singapore/i);
    assert.match(log, /SIA 32.+cleared to land/i);
    await page.locator('#pause').click();
    await page
      .locator('#ptt')
      .getByText('Mic off', { exact: true })
      .waitFor({ state: 'attached' });
    console.log(
      'PASS live arrival check-in, push-to-talk, transcription, SFO clearance, readback playback, and mic disarm.',
    );
    console.log(await timing.textContent());
  } catch (error) {
    console.error({
      requests: errors,
      mic: await page
        .locator('#ptt')
        .textContent({ timeout: 1000 })
        .catch(() => ''),
      log: await page
        .locator('#communications')
        .textContent({ timeout: 1000 })
        .catch(() => ''),
    });
    throw error;
  } finally {
    await page.close();
  }
}

async function groundDialogue(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const audio = {
    contentType: 'audio/wav',
    body: Buffer.from(wav([new Uint8Array(4800)], 4800)),
  };
  const proposals = [
    'taxi to runway 28R via A L F C',
    'taxi to runway 28R via A F C',
  ];
  let transcript = '';
  let attempts = 0;
  try {
    await page.clock.install();
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    const departure = Object.values(
      session('sfoSchedule@630+1').fresh('ground').planes,
    ).find((p) => p.flight === 'UAL573');
    assert(departure);
    await page.route('**/api/radio/transcribe', (route) => {
      const headers = route.request().headers();
      assert.deepEqual(decodeRoster(headers['x-short-final-roster']), [
        departure.id,
      ]);
      return route.fulfill({ json: { text: transcript } });
    });
    await page.route('**/api/radio/readback', (route) => route.fulfill(audio));
    await page.route('**/api/radio/reply', (route) => {
      const cue = route.request().postDataJSON();
      assert.equal(cue.dialogue.situation.station, 'ground');
      assert.equal(cue.dialogue.transmission, transcript);
      return route.fulfill({ json: { instruction: proposals[attempts++] } });
    });
    await page.goto(url);
    await chooseWindow(page, '10:30', 1);
    await page.getByRole('radio', { name: 'Ground', exact: true }).check();
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceShift(page, 38000);
    await page.getByText('Hold to transmit', { exact: true }).waitFor();
    const transmit = async (instruction: string, restart = '') => {
      transcript =
        restart +
        'United five seventy-three, San Francisco Ground, ' +
        instruction;
      await page.keyboard.down('Space');
      await page.getByText('Transmitting', { exact: true }).waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    const log = page.locator('#log');
    const taxi = log
      .locator('.clearance')
      .filter({ hasText: /Taxi to runway two eight right/i });
    await transmit(
      'runway 28R taxi via Alpha Foxtrot Charlie or Alpha Lima Foxtrot Charlie',
    );
    await log.getByText(/route is unavailable or ambiguous/i).waitFor();
    assert.equal(attempts, 0);
    const order = 'please take Alpha Foxtrot Charlie to runway two eight right';
    await transmit(order);
    await log.getByText(/United five seventy three, say again/i).waitFor();
    assert.equal(attempts, 1);
    assert.equal(await taxi.count(), 0);
    await transmit(order);
    await taxi
      .filter({ hasText: /via Al(?:f|ph)a Foxtrot Charlie/i })
      .waitFor();
    await transmit('hold position', 'Okay, um, ');
    await log
      .locator('.clearance')
      .filter({ hasText: /Holding position/i })
      .waitFor();
    assert.equal(await taxi.count(), 1);
    assert.equal(attempts, 2);
    const exported = await downloadLog(page, page.locator('#communications'));
    const { turns } = JSON.parse(
      /Radio diagnostics \(JSON\)\n([^\n]+)/.exec(exported)![1],
    );
    assert.deepEqual(
      turns.map(({ outcome, proposal }) => [outcome, proposal]),
      [
        ['direct_rejected', undefined],
        ['proposal_rejected', proposals[0]],
        ['proposal_accepted', proposals[1]],
        ['direct_accepted', undefined],
      ],
    );
    assert.ok(turns[1].transcript.endsWith(order));
    assert.match(turns[3].transcript, /^Okay, um, United five seventy-three/);
    assert.match(exported, /route is unavailable or ambiguous/i);
    assert.match(exported, /\[ground\] You · United five seventy-three/i);
    assert.match(exported, /Holding position/i);
    assert.equal(
      await log.locator('.tx').filter({ hasText: order }).count(),
      2,
    );
    console.log(
      'PASS Ground push-to-talk rejects ambiguity and a substituted route, reads back the verified taxi route once, and accepts a direct hold.',
    );
  } finally {
    await page.close();
  }
}

async function arrivalTaxiByVoice(browser: Browser, url: string) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const audio = {
    contentType: 'audio/wav',
    body: Buffer.from(wav([new Uint8Array(4800)], 4800)),
  };
  const route = 'B B5 A Y A M1 M4';
  const transcript =
    'Singapore thirty two, San Francisco Ground, taxi via Bravo Bravo five Alpha Yankee Alpha Mike one Mike four to the ramp';
  const readbacks: string[] = [];
  let uploads = 0;
  try {
    await page.clock.install();
    await page.route('**/api/radio/status', (request) =>
      request.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/transcribe', (request) => {
      uploads++;
      return request.fulfill({ json: { text: transcript } });
    });
    await page.route('**/api/radio/readback', (request) => {
      const cue = request.request().postDataJSON();
      if (cue.radio === 'groundTaxi' && cue.id === 'SINGAPORE 32')
        readbacks.push(cue.destination);
      return request.fulfill(audio);
    });
    await page.goto(url);
    await namedButton(page, 'Practice').click();
    await page.getByRole('radio', { name: 'Ground', exact: true }).check();
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await namedButton(page, '8×').click();
    await advanceShift(page, 19_000);
    await namedButton(page, '8×').click();
    const arrival = strip(page, 'SIA32');
    const taxiRequest = arrival.getByText('Requests taxi', { exact: true });
    await taxiRequest.waitFor();
    await arrival.click();
    await namedButton(page, 'Taxi to the ramp No runway crossings').hover();
    assert.equal(
      await page.getByRole('button', { name: /via B B5/ }).count(),
      0,
    );

    const radar = page.locator('#radar');
    const [width, height] = await radar.evaluate((el) => [
      el.clientWidth,
      el.clientHeight,
    ]);
    setScenery(practice.airport, sfoScenery);
    const projection = radarProjection(
      width,
      height,
      surfaceMap(practice.airport).bounds,
    );
    // This point lies on the B5 branch, beyond the other paths to the stand.
    const [x, y] = projection.project(-1722, -339);
    const showsClearedRoute = () =>
      radar.evaluate(
        (canvas: HTMLCanvasElement, { x, y }) => {
          const px = Math.round((x * canvas.width) / canvas.clientWidth);
          const py = Math.round((y * canvas.height) / canvas.clientHeight);
          const { data } = canvas
            .getContext('2d')!
            .getImageData(px - 3, py - 3, 7, 7);
          return data.some(
            (red, i) =>
              i % 4 === 0 &&
              red > 120 &&
              red < 170 &&
              data[i + 1] > 225 &&
              data[i + 2] > 165 &&
              data[i + 2] < 215,
          );
        },
        { x, y },
      );
    assert.equal(await showsClearedRoute(), false);

    await page.getByText('Hold to transmit', { exact: true }).waitFor();
    await page.keyboard.down('Space');
    await page.getByText('Transmitting', { exact: true }).waitFor();
    await delay(500);
    await page.keyboard.up('Space');
    const log = page.locator('#log');
    const readback = log.locator('.clearance').filter({
      hasText:
        /Taxi to the ramp via Bravo Bravo five Al(?:f|ph)a Yankee Al(?:f|ph)a Mike one Mike four, Singapore/i,
    });
    await readback.waitFor();
    await taxiRequest.waitFor({ state: 'hidden' });
    assert.equal(await arrival.getAttribute('aria-pressed'), 'true');
    await page.clock.runFor(64);
    assert.equal(await showsClearedRoute(), true);
    assert.equal(await readback.count(), 1);
    assert.equal(
      await log.locator('.tx').filter({ hasText: transcript }).count(),
      1,
    );
    assert.deepEqual(readbacks, [route]);
    assert.equal(uploads, 1);
    console.log(
      'PASS Singapore 32 took a voice-only arrival route via Bravo five and showed it on surface radar.',
    );
  } finally {
    await page.close();
  }
}

async function confirmLineupByVoice(browser: Browser, url: string) {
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
    const say = async (text: string) => {
      transcript = 'Delta nine seventy seven, ' + text;
      await page.keyboard.down('Space');
      await page.getByText('Transmitting', { exact: true }).waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    await say('say position');
    await log
      .getByText(/holding short of runway zero one right, Delta/i)
      .waitFor();
    await delay(1250);
    await say('ready for immediate?');
    await log.getByText(/Ready for immediate departure, Delta/i).waitFor();
    await delay(1250);
    await say('say again');
    await log
      .getByText(/Ready for immediate departure, Delta/i)
      .nth(1)
      .waitFor();
    await delay(1250);
    await say('stand by');
    await log.getByText(/Standing by, Delta/i).waitFor();
    await delay(1250);
    console.log(
      'PASS DAL977 position, immediate readiness, repeat and standby via browser push-to-talk.',
    );
    await say('runway zero one right land and wait');
    await log.getByText(/Confirm line up and wait/i).waitFor();
    await delay(1200);
    assert.equal(await flight.locator('[data-state="HOLD"]').count(), 1);
    await say('affirmative');
    await log
      .locator('.clearance')
      .filter({ hasText: /line up and wait/i })
      .waitFor();
    await delay(1000);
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

async function pilotDialogue(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const pcm = new Uint8Array(14400);
  const audio = {
    contentType: 'audio/wav',
    body: Buffer.from(wav([pcm], pcm.length)),
  };
  const requests = [];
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
          json: { instruction: 'runway 28L cleared to land' },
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
    await page.getByText('Hold to transmit', { exact: true }).waitFor();
    const transmit = async () => {
      await page.keyboard.down('Space');
      await page.getByText('Transmitting', { exact: true }).waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    await transmit();
    await page
      .locator('#log')
      .getByText('Negative, Singapore thirty two.')
      .waitFor();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].dialogue.situation.clearance, null);
    assert.equal(requests[0].dialogue.transmission, transcript);
    const plane = strip(page, 'SIA32');
    assert.equal(await plane.getByText('LAND', { exact: true }).count(), 0);
    transcript = 'Singapore 32 are you cleared to land runway 28 left?';
    await transmit();
    const log = page.locator('#log');
    await log.getByText(/Singapore thirty two, say again/i).waitFor();
    assert.equal(requests.length, 2);
    assert.equal(await plane.getByText('LAND', { exact: true }).count(), 0);
    transcript = 'Singapore 32 you are cleared to land runway 28 left';
    await transmit();
    await plane.getByText('LAND', { exact: true }).waitFor();
    await log
      .locator('.clearance')
      .filter({ hasText: /cleared to land/i })
      .waitFor();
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
      'PASS push-to-talk questions, rejected and accepted AI proposals, and direct clearances.',
    );
  } finally {
    await page.close();
  }
}

async function radioWorkbench(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const pcm = new Uint8Array(14400);
  const requests = [];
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

async function main() {
  const { url, close } = await launchPreview(root, liveRadio);
  let browser;
  let tempDir;
  try {
    // Forcing SwiftShader can stall input and audio callbacks even with WebGL disabled.
    const args =
      smoke || liveRadio
        ? [
            '--disable-webgl',
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
          ]
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    if (liveRadio) {
      tempDir = await mkdtemp(join(root, 'node_modules/.shortfinal-radio-'));
      const audio = join(tempDir, 'test-mic.wav');
      await promisify(execFile)('ffmpeg', [
        '-v',
        'error',
        '-nostdin',
        '-i',
        join(root, 'e2e/fixtures/sfo-sia32-28l.webm'),
        '-af',
        // Chromium starts the file when the first hold opens the microphone.
        `adelay=${radioLeadInMs},apad=pad_dur=6`,
        '-ac',
        '1',
        '-ar',
        '48000',
        '-c:a',
        'pcm_s16le',
        audio,
      ]);
      args.push('--use-file-for-fake-audio-capture=' + audio);
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args,
    });
    if (liveRadio) {
      await radio(browser, url);
    } else if (smoke) {
      await fullDay(
        browser,
        url,
        { viewport: { width: 1440, height: 900 } },
        { checkPause: true },
      );
      await presetCheckIns(browser, url);
      await clickRadio(browser, url);
      await practiceRadioFallbacks(browser, url);
      await practiceCrossing(browser, url);
      await lateGoAround(browser, url);
      await sessionChoices(browser, url);
      await quietTimeControls(browser, url);
      await departureCrossing(browser, url);
      await eveningTaxi(browser, url);
      await departureEntryChoice(browser, url);
      await groundPositions(browser, url);
      await unsafeLanding(browser, url);
      await pilotDialogue(browser, url);
      await confirmLineupByVoice(browser, url);
      await groundDialogue(browser, url);
      await arrivalTaxiByVoice(browser, url);
      await exerciseMicPermission(browser, url);
      await exerciseLiveMic(browser, url);
      await exerciseOverlap(browser, url);
      await radioWorkbench(browser, url);
    } else {
      for (const [width, height] of [
        [1280, 720],
        [1440, 900],
        [1920, 1080],
      ]) {
        await fullDay(
          browser,
          url,
          { viewport: { width, height } },
          { checkPause: width === 1440 },
        );
      }
      await fullDay(browser, url, devices['iPhone 13'], { mobile: true });
      await sfo(browser, url);
      console.log(
        'PASS SFO custom hour fleet, UAL1243 landing clearance, WebGL tower, camera controls, and strip clearances.',
      );
      await workbench(browser, url);
      console.log(
        'PASS workbench airport layers, scenario schedule, and catalogue-derived aircraft.',
      );
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      await close();
      if (tempDir) await rm(tempDir, { recursive: true, force: true });
    }
  }
}

await main();
