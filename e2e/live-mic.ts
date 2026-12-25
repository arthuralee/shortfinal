import { encodeRoster } from '../src/radio/transcription-roster.ts';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer, request, type ServerResponse } from 'node:http';
import { json } from 'node:stream/consumers';
import { setTimeout as delay } from 'node:timers/promises';
import type { Browser, WebSocketRoute } from 'playwright';
import type { RadioCue } from '../src/radio/types.ts';

const scenario = 'sfoPacific';
const clearance = 'Singapore 32 runway 28 right cleared to land';
const sampleRate = 24_000;
const firstChunkBytes = sampleRate * 2 * 0.48;

export async function exerciseMicPermission(browser: Browser, url: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(12_000);
  let uploads = 0;
  try {
    await page.route('**/api/radio/status', (route) =>
      route.fulfill({ json: { enabled: true } }),
    );
    await page.route('**/api/radio/readback', (route) =>
      route.fulfill({ status: 503 }),
    );
    await page.route('**/api/radio/transcribe', (route) => {
      uploads++;
      return route.fulfill({ json: { text: clearance } });
    });
    await page.addInitScript(() => {
      const devices = navigator.mediaDevices;
      const open = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async (options) => {
        const data = document.body.dataset;
        data.prompts = String(Number(data.prompts ?? 0) + 1);
        const result = await new Promise<Event>((resolve) =>
          window.addEventListener('answer-mic', resolve, { once: true }),
        );
        if (!(result as CustomEvent).detail)
          throw new DOMException('Denied', 'NotAllowedError');
        const stream = await open(options);
        const track = stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => {
          stop();
          data.stopped = data.prompts;
        };
        return stream;
      };
      const start = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function (timeslice) {
        const data = document.body.dataset;
        data.recordings = String(Number(data.recordings ?? 0) + 1);
        start.call(this, timeslice);
      };
    });
    await page.goto(url);
    await page.getByRole('button', { name: 'Practice', exact: true }).click();
    await page.locator('#start').click();
    const ptt = page.locator('#ptt');
    const idle = ptt.getByText('Hold to transmit', { exact: true });
    const opening = ptt.getByText('Opening mic…', { exact: true });
    const answer = (allow: boolean) =>
      page.evaluate(
        (detail) =>
          window.dispatchEvent(new CustomEvent('answer-mic', { detail })),
        allow,
      );
    await idle.waitFor();
    assert.equal(await page.locator('body').getAttribute('data-prompts'), null);
    await page.keyboard.down('Space');
    await opening.waitFor();
    await page.keyboard.up('Space');
    await answer(true);
    await idle.waitFor();
    assert.equal(
      await page.locator('body').getAttribute('data-recordings'),
      null,
    );
    await page.locator('#pause').click();
    await page.locator('body[data-stopped="1"]').waitFor();
    await page.locator('#resume').click();
    await page.keyboard.down('Space');
    await opening.waitFor();
    await page.locator('#pause').click();
    await answer(true);
    await page.locator('body[data-stopped="2"]').waitFor();
    await page.keyboard.up('Space');
    await page.locator('#resume').click();
    await page.keyboard.down('Space');
    await opening.waitFor();
    await answer(false);
    await idle.waitFor();
    await page.keyboard.up('Space');
    assert.equal(uploads, 0);

    const departure = page
      .locator('#strips .strip')
      .filter({ hasText: 'UAL234' });
    await departure.click();
    assert.equal(await departure.getAttribute('aria-pressed'), 'true');
    await ptt.hover();
    await page.mouse.down();
    await opening.waitFor();
    await answer(true);
    await ptt.getByText('Transmitting', { exact: true }).waitFor();
    await delay(400);
    assert.equal(uploads, 0);
    await page.mouse.up();
    await page
      .locator('#strips .strip')
      .getByText('LAND', { exact: true })
      .waitFor();
    assert.equal(uploads, 1);
    assert.equal(await departure.getAttribute('aria-pressed'), 'true');
    assert.equal(
      await page.locator('body').getAttribute('data-recordings'),
      '1',
    );
    console.log(
      'PASS push-to-talk ignores early release and late grants after pause, then records on the first hold after a denial.',
    );
  } finally {
    await page.close();
  }
}

function tone(sampleCount: number) {
  const pcm = Buffer.alloc(sampleCount * 2);
  for (let sample = 0; sample < sampleCount; sample++) {
    const amplitude = Math.round(
      4_000 * Math.sin((2 * Math.PI * 440 * sample) / sampleRate),
    );
    pcm.writeInt16LE(amplitude, sample * 2);
  }
  return pcm;
}

export async function exerciseLiveMic(
  browser: Browser,
  url: string,
): Promise<void> {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(8_000);
  const events = new EventEmitter();
  const event = (name: string) =>
    once(events, name, { signal: AbortSignal.timeout(8_000) }).catch(
      (cause) => {
        throw new Error(`Timed out waiting for live radio ${name}`, { cause });
      },
    );
  const errors: string[] = [];
  const readbacks: RadioCue[] = [];
  const unexpectedRequests: string[] = [];
  let landingAudio: ServerResponse | undefined;
  let released = false;
  const checkInPcm = tone(sampleRate * 0.16);
  const landingPcm = tone(sampleRate * 1.6);

  // Keep the audio response on the page's origin and deliver both chunks over HTTP.
  const server = createServer(async (req, res) => {
    const path = req.url ?? '/';
    try {
      if (path === '/api/radio/status') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(
          JSON.stringify({
            enabled: true,
            liveTranscription: true,
            speculative: true,
            streamPlayback: true,
            realtimeVoice: true,
          }),
        );
      }
      if (path === '/api/radio/readback') {
        const cue = (await json(req)) as RadioCue;
        readbacks.push(cue);
        assert.equal(req.method, 'POST');
        assert.match(req.headers.accept ?? '', /\baudio\/pcm\b/);
        assert.equal(cue.scenario, scenario);
        const pcm = cue.radio === 'land' ? landingPcm : checkInPcm;
        res.setHeader('Content-Type', 'audio/pcm');
        res.setHeader('X-PCM-Bytes', pcm.length);
        if (cue.radio !== 'land') return res.end(pcm);
        assert.equal(cue.id, 'SINGAPORE 32');
        assert.equal(cue.rwy, '28R');
        assert.equal(
          released,
          false,
          'Speculative readback started during PTT',
        );
        landingAudio = res;
        res.write(pcm.subarray(0, firstChunkBytes));
        events.emit('prediction');
        return;
      }
      if (path.startsWith('/api/radio/')) {
        unexpectedRequests.push(path);
        req.resume();
        res.statusCode = 500;
        return res.end();
      }
      const upstream = request(url, { path }, (response) => {
        res.writeHead(response.statusCode ?? 500, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => res.destroy());
      upstream.end();
    } catch (error) {
      errors.push(String(error));
      res.statusCode = 500;
      res.end();
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));

  let frames = 0;
  let bytes = 0;
  let starts = 0;
  let commits = 0;
  try {
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    await page.routeWebSocket('**/api/radio/live', (socket) => {
      let started = false;
      let committed = false;
      let sentPartial = false;
      socket.onMessage((message) => {
        try {
          if (typeof message === 'string') {
            const control = JSON.parse(message);
            if (control.type === 'start') {
              assert.deepEqual(control, {
                type: 'start',
                scenario,
                roster: encodeRoster(['SINGAPORE 32']),
              });
              assert(!started, 'One start per live microphone turn');
              started = true;
              starts++;
            } else {
              assert.equal(control.type, 'commit');
              assert(started && !committed && released && sentPartial);
              committed = true;
              commits++;
              events.emit('commit', socket);
            }
            return;
          }
          assert(started && !committed, 'PCM arrives between start and commit');
          assert(message.length > 0 && message.length % 2 === 0);
          frames++;
          bytes += message.length;
          if (!sentPartial && bytes >= 9_600) {
            sentPartial = true;
            socket.send(JSON.stringify({ type: 'partial', text: clearance }));
          }
        } catch (error) {
          errors.push(String(error));
        }
      });
    });

    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.getByRole('button', { name: 'Practice', exact: true }).click();
    await page.locator('#start').click();
    await page.locator('#log-toggle').click();
    const log = page.locator('#log');
    const caption = page.locator('#caption');
    await log
      .getByText(/Singapore thirty two, visual for two eight right/)
      .waitFor();
    await caption.waitFor({ state: 'hidden' });

    const ptt = page.locator('#ptt');
    await ptt.getByText('Hold to transmit', { exact: true }).waitFor();
    await Promise.all([
      event('prediction'),
      page.keyboard.down('Space'),
      ptt.getByText('Transmitting', { exact: true }).waitFor(),
    ]);

    const cleared = page
      .locator('#strips .strip')
      .filter({ hasText: 'SIA32' })
      .getByText('LAND', { exact: true });
    const pilotLine = log.locator('.clearance').getByText(/cleared to land/i);
    const timing = page.locator('#radio-timing');
    assert(
      frames > 1 && bytes >= 9_600,
      'AudioWorklet streamed PCM during PTT',
    );
    assert.equal(commits, 0);
    assert.equal(await cleared.count(), 0);
    assert.equal(await pilotLine.count(), 0);

    released = true;
    const [[socket]] = await Promise.all([
      event('commit') as Promise<[WebSocketRoute]>,
      page.keyboard.up('Space'),
    ]);
    await ptt.getByText('Receiving', { exact: true }).waitFor();
    assert.equal(
      await cleared.count(),
      0,
      'Commit waits for the final transcript',
    );
    assert.equal(await pilotLine.count(), 0);
    const final =
      clearance +
      ', caution wake turbulence, Boeing triple seven departing the parallel';
    socket.send(JSON.stringify({ type: 'final', text: final }));

    await log.locator('.tx').getByText(final).waitFor();
    await timing.filter({ hasText: /^Last readback / }).waitFor();
    await pilotLine.waitFor();
    assert.doesNotMatch(await pilotLine.innerText(), /wake|boeing/i);
    assert(landingAudio && !landingAudio.writableEnded);
    // Wait for a gap, then send the remaining samples and observe speech resume.
    await caption.waitFor({ state: 'hidden' });
    assert.equal(
      await cleared.count(),
      0,
      'A gap in streaming audio is not the end of the readback',
    );
    landingAudio.end(landingPcm.subarray(firstChunkBytes));
    await caption.getByText(/cleared to land/i).waitFor();
    assert.equal(
      await cleared.count(),
      0,
      'The last audio chunk is still playing',
    );
    await caption.waitFor({ state: 'hidden' });
    await cleared.waitFor();

    assert.equal(await pilotLine.count(), 1);
    assert.equal(await log.locator('.radio-error').count(), 0);
    assert.equal(starts, 1);
    assert.equal(commits, 1);
    assert.equal(readbacks.filter((cue) => cue.radio === 'land').length, 1);
    assert.deepEqual(unexpectedRequests, []);
    assert.deepEqual(errors, []);
    console.log(
      'PASS live push-to-talk streams PCM and plays one speculative readback after final clearance.',
    );
  } finally {
    try {
      await page.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
}
