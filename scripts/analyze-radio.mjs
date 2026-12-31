// Run locally with node scripts/analyze-radio.mjs recording.mp3 > activity.json
// The detector measures audio, not speaker turns. Squelch, noise and short
// pauses can all change the boundaries. Never infer readback delay from gaps.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const frameMs = 20;
const samples = 320;
const thresholdDb = -50;
const bridgeMs = 100;
const minBurstMs = 140;
const powerLimit = 32768 ** 2 * 10 ** (thresholdDb / 10);

function channel() {
  const bursts = [];
  const activity = [];
  let start, end;
  function close() {
    if (end - start >= minBurstMs) bursts.push({ start, end });
  }
  function frame(ms, power) {
    const minute = Math.floor(ms / 60000);
    activity[minute] ??= 0;
    if (power <= powerLimit) return;
    activity[minute] += frameMs;
    if (start === undefined || ms - end > bridgeMs) {
      if (start !== undefined) close();
      start = ms;
    }
    end = ms + frameMs;
  }
  function report(duration) {
    if (start !== undefined) close();
    return {
      activePercent: +(
        (100 * activity.reduce((a, b) => a + b, 0)) /
        duration
      ).toFixed(2),
      activeSecondsPerMinute: activity.map((ms) => ms / 1000),
      durationMs: percentiles(bursts.map((b) => b.end - b.start)),
      gapMs: percentiles(
        bursts.slice(1).map((b, i) => b.start - bursts[i].end),
      ),
      burstsMs: bursts,
    };
  }
  return { frame, report };
}

function percentiles(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return Object.fromEntries(
    [10, 50, 90].map((p) => [
      'p' + p,
      values[Math.round(((values.length - 1) * p) / 100)],
    ]),
  );
}

export async function measureRadio(pcm, count) {
  const channels = Array.from({ length: count }, channel);
  const bytes = samples * 2 * count;
  let tail = Buffer.alloc(0),
    ms = 0;
  for await (const chunk of pcm) {
    const data = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    let pos = 0;
    for (; pos + bytes <= data.length; pos += bytes) {
      for (let c = 0; c < count; c++) {
        let power = 0;
        for (let i = pos + c * 2; i < pos + bytes; i += count * 2)
          power += data.readInt16LE(i) ** 2;
        channels[c].frame(ms, power / samples);
      }
      ms += frameMs;
    }
    tail = data.subarray(pos);
  }
  if (!ms) throw new Error('No complete audio frames');
  return {
    durationMs: ms,
    detector: { frameMs, thresholdDb, bridgeMs, minBurstMs },
    channels: channels.map((c) => c.report(ms)),
  };
}

async function analyze(file) {
  const input = resolve(file);
  const count = Number(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=channels',
        '-of',
        'csv=p=0',
        input,
      ],
      { encoding: 'utf8' },
    ),
  );
  if (![1, 2].includes(count)) throw new Error('Expected mono or stereo audio');
  const decoder = spawn(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-i',
      input,
      '-map',
      '0:a:0',
      '-ar',
      '16000',
      '-f',
      's16le',
      'pipe:1',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const [[code], result] = await Promise.all([
    once(decoder, 'close'),
    measureRadio(decoder.stdout, count),
  ]);
  if (code !== 0) throw new Error('Audio decoding failed');
  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.argv.length !== 3) throw new Error('Expected one recording path');
  await analyze(process.argv[2]);
}
