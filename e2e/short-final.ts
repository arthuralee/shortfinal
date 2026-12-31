import { exerciseOverlap } from './radio-overlap.ts';
import { exerciseLiveMic, exerciseMicPermission } from './live-mic.ts';
import { execFile } from 'node:child_process';
import { launchPreview } from './preview.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, devices } from 'playwright';

import { canvasMode, liveRadio, radioLeadInMs } from './helpers/game.ts';
import {
  lateGoAround,
  practiceCrossing,
  unsafeLanding,
} from './gameplay/arrivals.ts';
import { presetCheckIns, departureCrossing } from './gameplay/departures.ts';
import {
  eveningTaxi,
  departureEntryChoice,
  groundPositions,
} from './gameplay/ground.ts';
import {
  sessionChoices,
  quietTimeControls,
  rainstormShift,
} from './gameplay/shifts.ts';
import { clickRadio, practiceRadioFallbacks } from './radio/clicks.ts';
import { radio } from './radio/live.ts';
import { groundDialogue, arrivalTaxiByVoice } from './radio/ground.ts';
import { confirmLineupByVoice, pilotDialogue } from './radio/tower.ts';
import { radioWorkbench } from './radio/workbench.ts';
import { fullDay } from './rendering/workstation.ts';
import { sfo, workbench } from './rendering/tower.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
async function main() {
  const { url, close } = await launchPreview(root, liveRadio);
  let browser;
  let tempDir;
  try {
    // Forcing SwiftShader can stall input and audio callbacks even with WebGL disabled.
    const args =
      canvasMode || liveRadio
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
    } else if (canvasMode) {
      if (process.argv.includes('--smoke')) {
        await fullDay(
          browser,
          url,
          { viewport: { width: 1440, height: 900 } },
          { checkPause: true },
        );
        await clickRadio(browser, url);
        await exerciseLiveMic(browser, url);
      }
      if (process.argv.includes('--gameplay')) {
        await presetCheckIns(browser, url);
        await practiceCrossing(browser, url);
        await lateGoAround(browser, url);
        await sessionChoices(browser, url);
        await rainstormShift(browser, url);
        await quietTimeControls(browser, url);
        await departureCrossing(browser, url);
        await eveningTaxi(browser, url);
        await departureEntryChoice(browser, url);
        await groundPositions(browser, url);
        await unsafeLanding(browser, url);
      }
      if (process.argv.includes('--radio')) {
        await practiceRadioFallbacks(browser, url);
        await pilotDialogue(browser, url);
        await confirmLineupByVoice(browser, url);
        await groundDialogue(browser, url);
        await arrivalTaxiByVoice(browser, url);
        await exerciseMicPermission(browser, url);
        await exerciseOverlap(browser, url);
        await radioWorkbench(browser, url);
      }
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
