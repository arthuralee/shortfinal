import assert from 'node:assert/strict';
import { launchPreview } from './preview.ts';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));

async function stageCatalog(directory: string) {
  const inputs = [
    'src',
    'public',
    'debug',
    'index.html',
    'radio-check.html',
    'package.json',
    'package-lock.json',
    'vite.client.ts',
    'vite.content.ts',
    'scripts',
  ];
  await Promise.all(
    inputs.map((name) =>
      cp(join(root, name), join(directory, name), { recursive: true }),
    ),
  );
  const dependencies = join(directory, 'node_modules');
  await mkdir(dependencies);
  await Promise.all(
    (await readdir(join(root, 'node_modules')))
      .filter((name) => !name.startsWith('.'))
      .map((name) =>
        symlink(join(root, 'node_modules', name), join(dependencies, name)),
      ),
  );
  const airport = join(directory, 'src/airports/lake');
  await mkdir(join(airport, 'scenarios'), { recursive: true });
  await writeFile(
    join(airport, 'airport.ts'),
    "import { lakeExpansion } from '../../certification/fixtures/lake.ts';\nexport default lakeExpansion.airport;\n",
  );
  await writeFile(
    join(airport, 'scenarios/lake.scenario.ts'),
    "export { lakeExpansion as default } from '../../../certification/fixtures/lake.ts';\n",
  );
}

async function advanceUntil(page: Page, target: Locator, seconds: number) {
  const scenes = page.locator('#cab, #radar, #air-radar');
  await scenes.evaluateAll((elements) =>
    elements.forEach((element) => element.setAttribute('hidden', '')),
  );
  try {
    for (
      let elapsed = 0;
      elapsed < seconds && !(await target.isVisible());
      elapsed += 5
    )
      await page.clock.runFor(5000);
    assert(
      await target.isVisible(),
      `${target} did not appear within ${seconds} seconds`,
    );
  } finally {
    await scenes.evaluateAll((elements) =>
      elements.forEach((element) => element.removeAttribute('hidden')),
    );
  }
}

async function exerciseAirport(
  browser: Browser,
  url: string,
  unavailable: 'paint' | 'mesh',
) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(60_000);
  const path =
    unavailable === 'paint'
      ? '/models/liveries/ual-b738.webp'
      : '/models/equipment/b738-scimitar.glb';
  const errors: string[] = [];
  let assetMissing = false;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    const name = new URL(response.url()).pathname;
    if (response.status() === 404 && name === path) assetMissing = true;
    else if (response.status() >= 400 && name !== '/favicon.ico')
      errors.push(`${response.status()} ${name}`);
  });
  await page.route('**' + path, (route) => route.fulfill({ status: 404 }));
  try {
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    const response = await page.goto(url);
    assert(response?.ok(), 'Preview response: ' + (await response?.text()));
    await page.locator('#shift-airport').selectOption({ label: 'Lake Field' });
    await page
      .getByRole('button', { name: 'Lake Practice', exact: true })
      .click();
    assert(await page.locator('#setup-tabs').isHidden());
    await page.locator('#shift-settings summary').click();
    await page.locator('#radio-mode').selectOption('text');
    assert.equal(
      await page.locator('.frequency-box strong').innerText(),
      '120.300',
    );
    await page.getByRole('button', { name: 'Take the tower' }).click();
    assert(
      !assetMissing,
      'The menu should not preload models for the inspector',
    );
    const arrival = page.getByRole('button', { name: /^UAL 1243,/ });
    await arrival.click();
    assert.equal(
      await page.getByRole('button', { name: 'Inspect 3D' }).count(),
      0,
    );
    await page.getByRole('button', { name: 'Clear to land' }).click();
    await arrival.getByText('LAND', { exact: true }).waitFor();
    await page.locator('#log-toggle').click();
    await page
      .locator('#log')
      .getByText(/runway zero nine, cleared to land/i)
      .last()
      .waitFor();
    await page.locator('#log-toggle').click();
    if (unavailable === 'paint') {
      await arrival.click();
      await advanceUntil(
        page,
        arrival.locator('.strip-state[data-state="CLR"]'),
        160,
      );
      await page
        .getByRole('button', { name: 'Contact ground', exact: true })
        .click();
      await advanceUntil(
        page,
        page.locator('#moves').filter({ hasText: /^01$/ }),
        60,
      );
      const departure = page.getByRole('button', { name: /^UAL 77, A35K,/ });
      await advanceUntil(
        page,
        departure.locator('.strip-state[data-state="HOLD"]'),
        60,
      );
      await departure.click();
      await page.getByRole('button', { name: 'Clear for takeoff' }).click();
      await advanceUntil(
        page,
        departure.locator('.strip-state[data-state="AIR"]'),
        90,
      );
      await departure.click();
      await page
        .getByRole('button', { name: 'Contact departure', exact: true })
        .click();
      // The shift can finish on the very next tick, in the same clock second.
      assert.equal(await page.locator('#moves').innerText(), '02');
      await page.clock.runFor(100);
      await page.getByText(/2 movements completed · 0 conflicts/).waitFor();
      assert.equal(await page.locator('#alerts').innerText(), '00');
    } else {
      assert(
        await page.locator('#cab').isVisible(),
        'Canvas tower remains available',
      );
    }
    assert(!assetMissing, 'The Canvas shift should not fetch aircraft models');
    await page.clock.resume();
    await page.goto(
      url + '/debug/?tab=aircraft&aircraft=b738-scimitar--ual-b738',
    );
    if (unavailable === 'paint') {
      await page
        .locator('#aircraft-render-label')
        .filter({ hasText: 'Live 3D' })
        .waitFor();
      await page.locator('#orbit-right').click();
    } else await page.locator('#aircraft-preview').waitFor();
    assert(assetMissing, `Expected unavailable ${unavailable} asset: ${path}`);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

const directory = await mkdtemp(join(tmpdir(), 'shortfinal-certification-'));
try {
  await stageCatalog(directory);
  const { url, close } = await launchPreview(directory);
  try {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    try {
      for (const unavailable of ['paint', 'mesh'] as const)
        await exerciseAirport(browser, url, unavailable);
      console.log(
        'PASS Lake Field menu selection, arrival, departure, and visual fallbacks.',
      );
    } finally {
      await browser.close();
    }
  } finally {
    await close();
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
