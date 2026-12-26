import assert from 'node:assert/strict';
import type { Page, Locator } from 'playwright';

export async function checkMobileRadars(page: Page) {
  const client = await page.context().newCDPSession(page);
  const tab = (mode: string) => page.locator('#' + mode + '-tab');
  async function picture(canvas: Locator) {
    await page.clock.runFor(48);
    return canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
  }
  async function drag(x: number, y: number, pinch: boolean) {
    const points = (dx: number) =>
      pinch
        ? [
            { id: 1, x: x - dx, y },
            { id: 2, x: x + dx, y },
          ]
        : [{ id: 1, x: x + dx, y: y + dx / 2 }];
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: points(24),
    });
    for (const distance of [42, 60])
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: points(distance),
      });
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  }
  await page.locator('#pause').tap();
  try {
    // Reproduce the post-drag touch sequence without a synthesized click.
    const surface = tab('surface');
    const bounds = await surface.boundingBox();
    assert(bounds);
    const touch = {
      pointerType: 'touch',
      isPrimary: true,
      clientX: bounds.x + bounds.width / 2,
      clientY: bounds.y + bounds.height / 2,
    };
    await surface.dispatchEvent('pointerdown', touch);
    await surface.dispatchEvent('pointerup', { ...touch, clientX: -1 });
    assert.equal(await tab('air').getAttribute('aria-pressed'), 'true');
    await surface.dispatchEvent('pointerdown', touch);
    await surface.dispatchEvent('pointerup', touch);
    assert.equal(await surface.getAttribute('aria-pressed'), 'true');
    await tab('air').press('Enter');
    assert.equal(await tab('air').getAttribute('aria-pressed'), 'true');
    const views = [];
    for (const mode of ['air', 'surface']) {
      await tab(mode).tap();
      assert.equal(await tab(mode).getAttribute('aria-pressed'), 'true');
      const panel = page.locator('#' + mode + '-panel');
      const canvas = panel.locator('canvas');
      await canvas.scrollIntoViewIfNeeded();
      const box = await canvas.boundingBox();
      assert(box);
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      const start = await picture(canvas);
      await drag(x, y, true);
      const zoom = await picture(canvas);
      assert(zoom !== start, mode + ' pinch must change range');
      await drag(x, y, false);
      const pan = await picture(canvas);
      assert(pan !== zoom, mode + ' drag must move map');
      assert.equal(
        await panel.locator('.fit').getAttribute('aria-pressed'),
        'false',
      );
      views.push({ mode, canvas, pan, start, panel });
    }
    for (const { mode, canvas, pan, start, panel } of views) {
      await tab(mode).tap();
      assert.equal(await tab(mode).getAttribute('aria-pressed'), 'true');
      assert(
        (await picture(canvas)) === pan,
        mode + ' must retain its zoom and pan across tabs',
      );
      await panel.locator('.fit').tap();
      assert(
        (await picture(canvas)) === start,
        mode + ' reset must restore the original map',
      );
    }
    assert.equal(await page.locator('.strip[aria-pressed=true]').count(), 0);
    await tab('air').tap();
  } finally {
    await client.detach();
    await page.locator('#pause').tap();
  }
  console.log(
    'PASS mobile Air and Surface pinch, drag, tab persistence and reset.',
  );
}
