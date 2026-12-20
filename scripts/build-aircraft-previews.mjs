import { existsSync } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { createServer } from 'vite';
import { fleet } from '../src/debug/fleet-catalog.ts';
import { discoverContent } from '../vite.content.ts';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'public/models/previews');
const width = 640;
const height = 360;

async function render(url, planes) {
  const systemChromium = '/usr/bin/chromium';
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync(systemChromium) ? systemChromium : undefined),
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(new URL('graphics-credits.html', url).href);
    const capture = await page.evaluateHandle(
      async ({ width, height }) => {
        const { previewColumns, previewAngles, defaultTilt } =
          await import('/src/debug/aircraft-preview.ts');
        const { createAircraftInspector } =
          await import('/src/render/tower-3d.ts');
        const canvas = document.createElement('canvas');
        Object.assign(canvas.style, {
          width: `${width}px`,
          height: `${height}px`,
        });
        document.body.replaceChildren(canvas);
        const inspector = createAircraftInspector(canvas, { studio: true });
        if (!inspector.ready)
          throw new Error('Chromium could not initialize WebGL.');
        await inspector.environment;

        const sheet = document.createElement('canvas');
        sheet.width = width * previewColumns;
        sheet.height = height * Math.ceil((previewAngles + 1) / previewColumns);
        const context = sheet.getContext('2d', { willReadFrequently: true });
        return async (plane) => {
          if (!(await inspector.show(plane)))
            throw new Error(`Could not load ${plane.key}`);
          context.clearRect(0, 0, sheet.width, sheet.height);
          for (let i = 0; i <= previewAngles; i++) {
            if (i === previewAngles) inspector.orbit(Math.PI / 2, 1.48);
            else
              inspector.orbit((2 * Math.PI * i) / previewAngles, defaultTilt);
            const x = width * (i % previewColumns);
            const y = height * Math.floor(i / previewColumns);
            context.drawImage(canvas, x, y);
            const { data } = context.getImageData(x, y, width, height);
            if (
              canvas.width !== width ||
              canvas.height !== height ||
              !data.some((value, channel) => channel % 4 === 3 && value > 0)
            ) {
              throw new Error(`Unexpected frame ${i} for ${plane.key}`);
            }
          }
          return sheet.toDataURL('image/png').split(',')[1];
        };
      },
      { width, height },
    );

    for (const plane of planes) {
      const png = await capture.evaluate(
        (capturePlane, aircraft) => capturePlane(aircraft),
        plane,
      );
      const name = `${plane.key}.webp`;
      const path = resolve(output, name);
      await sharp(Buffer.from(png, 'base64'))
        .webp({ quality: 86, effort: 2 })
        .toFile(path);
      console.log(
        `${name} · ${Math.floor((await stat(path)).size / 1024)} KiB`,
      );
    }
  } finally {
    await browser.close();
  }
}

const { values } = parseArgs({
  options: {
    missing: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log('Usage: node scripts/build-aircraft-previews.mjs [--missing]');
} else {
  const planes = values.missing
    ? fleet.filter((plane) => !existsSync(resolve(output, `${plane.key}.webp`)))
    : fleet;
  if (planes.length) {
    await mkdir(output, { recursive: true });
    const server = await createServer({
      root,
      configFile: false,
      plugins: [discoverContent()],
      server: { host: '127.0.0.1', port: 0, watch: null },
    });
    try {
      await server.listen();
      const url = server.resolvedUrls?.local[0];
      if (!url?.startsWith('http://127.0.0.1:'))
        throw new Error('Vite did not provide a loopback server.');
      await render(url, planes);
    } finally {
      await server.close();
    }
  }
}
