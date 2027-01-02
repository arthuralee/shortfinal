import { decodeRoster } from '../../src/radio/transcription-roster.ts';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { type Browser } from 'playwright';
import { wav } from '../../src/server/voice.ts';
import { session } from '../../src/session/registry.ts';
import { practice } from '../../src/airports/sfo/scenarios/practice.scenario.ts';
import { radarProjection } from '../../src/render/view-math.ts';
import { surfaceMap } from '../../src/render/surface-radar.ts';
import { setScenery } from '../../src/render/scenery.ts';
import sfoScenery from '../../src/airports/sfo/scenery/index.ts';
import {
  strip,
  namedButton,
  chooseWindow,
  seedShift,
  advanceShift,
  downloadLog,
  waitForPilotTurn,
} from '../helpers/game.ts';

export async function groundDialogue(browser: Browser, url: string) {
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
  const advisory = 'caution birds reported near the ramp';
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
      return route.fulfill({
        json: { instruction: proposals[attempts++], advisories: [advisory] },
      });
    });
    await page.goto(url);
    await chooseWindow(page, '10:30', 1);
    await seedShift(page, 1);
    await page.getByRole('radio', { name: 'Ground', exact: true }).check();
    await page.locator('#start').click();
    await page.locator('#startscreen').waitFor({ state: 'hidden' });
    await page.locator('#log-toggle').click();
    await advanceShift(page, 38000);
    const log = page.locator('#log');
    await waitForPilotTurn(
      log.getByText(/United five seventy three, .*request taxi/i),
    );
    await page.getByText('Hold to transmit', { exact: true }).waitFor();
    const transmit = async (instruction: string, restart = '') => {
      transcript =
        restart +
        'United five seventy-three, San Francisco Ground, ' +
        instruction;
      await page.keyboard.down('Space');
      await page
        .locator('#ptt')
        .getByText('Transmitting', { exact: true })
        .waitFor();
      await delay(500);
      await page.keyboard.up('Space');
    };
    const taxi = log
      .locator('.clearance')
      .filter({ hasText: /Taxi to runway two eight right/i });
    await transmit(
      'runway 28R taxi via Alpha Foxtrot Charlie or Alpha Lima Foxtrot Charlie',
    );
    await waitForPilotTurn(
      log.getByText(/United five seventy three, say again the taxi route/i),
    );
    assert.equal(attempts, 0);
    const order =
      'please take Alpha Foxtrot Charlie to runway two eight right, ' +
      advisory;
    await transmit(order);
    await waitForPilotTurn(
      log.getByText(/United five seventy three, say again\.$/i),
    );
    assert.equal(attempts, 1);
    assert.equal(await taxi.count(), 0);
    await transmit(order);
    await waitForPilotTurn(
      taxi.filter({ hasText: /via Al(?:f|ph)a Foxtrot Charlie/i }),
    );
    await transmit('hold position', 'Okay, um, ');
    await log
      .locator('.clearance')
      .filter({ hasText: /Holding position/i })
      .waitFor();
    assert.equal(await taxi.count(), 1);
    assert.equal(await taxi.filter({ hasText: advisory }).count(), 0);
    assert.equal(attempts, 2);
    const exported = await downloadLog(page, page.locator('#communications'));
    const { turns } = JSON.parse(
      /Radio diagnostics \(JSON\)\n([^\n]+)/.exec(exported)![1],
    );
    assert.deepEqual(
      turns.map(
        ({ outcome, proposal }: { outcome: string; proposal?: string }) => [
          outcome,
          proposal,
        ],
      ),
      [
        ['direct_rejected', undefined],
        ['proposal_rejected', proposals[0]],
        ['proposal_accepted', proposals[1]],
        ['direct_accepted', undefined],
      ],
    );
    assert.ok(turns[1].transcript.endsWith(order));
    assert.match(turns[3].transcript, /^Okay, um, United five seventy-three/);
    assert.match(turns[0].reason, /route is unavailable or ambiguous/i);
    assert.match(exported, /\[ground\] UAL 573 .*say again the taxi route/i);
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

export async function arrivalTaxiByVoice(browser: Browser, url: string) {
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
    await page
      .locator('#ptt')
      .getByText('Transmitting', { exact: true })
      .waitFor();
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
