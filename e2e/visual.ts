import { chromium, type Page, type Browser } from 'playwright';
import { parseArgs } from 'node:util';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { launchPreview } from './preview.ts';
import { advanceShift, namedButton, openSetupDetails } from './helpers/game.ts';
import sharp from 'sharp';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    compare: { type: 'string' },
    scene: { type: 'string' },
  },
});
const output = resolve(values.out ?? 'visual.local');
const base = values.compare && resolve(values.compare);
if (base === output)
  throw Error('Use separate baseline and candidate directories');
const scenes = [
  'day',
  'night',
  'fog',
  'busy',
  'mobile',
  'aircraft',
  'fallback',
];
if (values.scene && !scenes.includes(values.scene))
  throw Error('Choose ' + scenes.join(', '));
const results: { name: string; changed?: number }[] = [];
async function capture(page: Page, name: string) {
  const path = join(output, name + '.png');
  await page.screenshot({ path, animations: 'disabled', timeout: 120000 });
  let changed: number | undefined;
  if (base) {
    const prior = join(output, name + '-prior.png');
    await copyFile(join(base, name + '.png'), prior);
    const [before, after] = await Promise.all(
      [prior, path].map((file) =>
        sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
      ),
    );
    const { width, height } = before.info;
    if (after.info.width !== width || after.info.height !== height)
      throw Error(name + ' viewport changed');
    const diff = Buffer.alloc(width * height);
    let total = 0;
    for (let p = 0; p < diff.length; p++) {
      const k = p * 3;
      const value = Math.max(
        ...[0, 1, 2].map((i) =>
          Math.abs(after.data[k + i] - before.data[k + i]),
        ),
      );
      if (value > 24) {
        diff[p] = 255;
        total++;
      }
    }
    await sharp(diff, { raw: { width, height, channels: 1 } })
      .png()
      .toFile(join(output, name + '-changes.png'));
    changed = total / (width * height);
  }
  results.push({ name, changed });
  console.log(
    name,
    changed === undefined
      ? 'captured'
      : (changed * 100).toFixed(2) + '% of pixels changed',
  );
}
async function field(page: Page, url: string, scene: string) {
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2025-01-01T00:00:05Z'));
  // Only the offline game page draws a one-word shift seed. No live radio.
  await page.addInitScript(() => {
    const draw = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView>(a: T): T => {
      if (a instanceof Uint32Array && a.length === 1) {
        a[0] = 12345;
        return a;
      }
      return draw(a);
    };
  });
  await page.goto(url);
  await openSetupDetails(page, 'custom-window');
  await page
    .locator('#shift-start-time')
    .fill(scene === 'night' ? '22:10' : scene === 'busy' ? '10:30' : '13:30');
  await openSetupDetails(page, 'shift-settings');
  await page.locator('#weather').selectOption(scene === 'fog' ? 'fog' : 'fair');
  await page.locator('#radio-mode').selectOption('text');
  await page.locator('#airport-sound').uncheck();
  await page.locator('#start').click();
  await page.locator('#startscreen').waitFor({ state: 'hidden' });
  await page.waitForLoadState('networkidle');
  const tower = page.locator('#cab3d.ready');
  for (let i = 0; i < 20 && !(await tower.isVisible()); i++)
    await page.clock.fastForward(50);
  await tower.waitFor();
  if (scene === 'busy') {
    await namedButton(page, '8×').click();
    await advanceShift(page, 26000);
    await namedButton(page, '8×').click();
  }
  await page.clock.fastForward(110);
  await page.waitForLoadState('networkidle');
  await page.clock.fastForward(110);
  await capture(page, scene);
  if (scene === 'day') {
    const rect = await tower.boundingBox();
    if (!rect) throw Error('Tower view missing');
    await page.mouse.move(rect.width * 0.68, rect.height * 0.52);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, -180);
      await page.clock.fastForward(110);
    }
    await capture(page, 'taxiways');
    await page.keyboard.press('r');
    await page.mouse.move(rect.width * 0.52, rect.height * 0.77);
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, -180);
      await page.clock.fastForward(110);
    }
    await capture(page, 'stands');
  }
}
async function review(browser: Browser, url: string, scene: string) {
  const mobile = scene === 'mobile';
  const page = await browser.newPage({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    hasTouch: mobile,
    isMobile: mobile,
    timezoneId: 'America/Los_Angeles',
  });
  page.setDefaultTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico'))
      errors.push(m.text());
  });
  try {
    if (scene === 'aircraft' || scene === 'fallback') {
      await page.goto(
        url +
          '/debug/?tab=aircraft&aircraft=b738-scimitar--dal-b738&view=' +
          (scene === 'aircraft' ? 'model' : 'fallback'),
      );
      await page
        .locator(scene === 'aircraft' ? '#model-view' : '#fallback-view')
        .waitFor();
      if (scene === 'aircraft')
        await page.getByText(/Textured model rendered/).waitFor();
      await page.waitForLoadState('networkidle');
      await capture(page, scene);
    } else await field(page, url, scene);
    if (errors.length) throw Error(errors.join('\n'));
  } finally {
    await page.close();
  }
}
await mkdir(output, { recursive: true });
const { url, close } = await launchPreview(process.cwd());
try {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    for (const scene of values.scene ? [values.scene] : scenes)
      await review(browser, url, scene);
    await writeFile(
      join(output, 'report.json'),
      JSON.stringify({ browser: browser.version(), results }, null, 2),
    );
    await writeFile(
      join(output, 'index.html'),
      `<!doctype html><meta name="viewport" content="width=device-width"><title>Short Final visual review</title>
 <style>body{font:16px system-ui;background:#132120;color:white}main{display:flex;flex-wrap:wrap}figure{margin:0;flex:1 1 400px}img{width:100%;max-width:1440px}figcaption{padding:8px}</style><h1>Short Final visual review</h1>` +
        results
          .map(
            ({ name, changed }) =>
              `<h2>${name} ${changed === undefined ? '' : (changed * 100).toFixed(2) + '% changed'}</h2><main>${(base ? ['-prior', '', '-changes'] : ['']).map((s) => `<figure><figcaption>${s.slice(1) || 'current'}</figcaption><a href="${name}${s}.png"><img src="${name}${s}.png"></a></figure>`).join('')}</main>`,
          )
          .join(''),
    );
  } finally {
    await browser.close();
  }
} finally {
  await close();
}
