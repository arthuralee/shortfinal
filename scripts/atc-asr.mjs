import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { clips, recordingSha256 } from './data/ksfo-asr.mjs';

const numbers = new Map(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ')
    .map((word, i) => [word, i]),
);
numbers.set('niner', 9);
numbers.set('oh', 0);
for (const [i, word] of 'twenty thirty forty fifty sixty seventy eighty ninety'
  .split(' ')
  .entries())
  numbers.set(word, 20 + 10 * i);

function normalize(text) {
  const words =
    text
      .toLowerCase()
      .replace(
        /\b0?([1-9]|[12]\d|3[0-6])([lr])\b/g,
        (_, n, side) => n + (side === 'l' ? ' left' : ' right'),
      )
      .replace(/(\d)\.(?=\d)/g, '$1 point ')
      .replace(/\balfa\b/g, 'alpha')
      .replace(/\bfox[ -]trot\b/g, 'foxtrot')
      .replace(/\btakeoff\b/g, 'take off')
      .replace(/\blineup\b/g, 'line up')
      .match(/[a-z]+|\d+|,/g) ?? [];
  const result = [];
  for (let i = 0; i < words.length; i++) {
    const separated = words[i - 1] === ',';
    let value = numbers.get(words[i]);
    const unit = numbers.get(words[i + 1]);
    if (value >= 20 && unit > 0 && unit < 10) {
      value += unit;
      i++;
    }
    const token = String(value ?? words[i]);
    if (token === ',') continue;
    // Commas separate adjacent number groups, e.g. a flight and a runway.
    if (!separated && /^\d+$/.test(token) && /^\d+$/.test(result.at(-1)))
      result[result.length - 1] += token;
    else result.push(token);
  }
  return ' ' + result.join(' ').replace(/(\d+) point (\d+)/g, '$1.$2') + ' ';
}

export function score(references, predictions) {
  const report = { verified: null, provisional: null };
  for (const { id, channel, status, terms } of references) {
    if (!['verified', 'provisional'].includes(status))
      throw new Error('Unknown reference status');
    const text = predictions.get(id);
    if (typeof text !== 'string')
      throw new Error('Missing prediction for ' + id);
    const summary = (report[status] ??= {
      clips: 0,
      complete: 0,
      overall: {},
      channels: {},
      categories: {},
      misses: [],
    });
    const transcript = normalize(text);
    const missed = [];
    for (const [category, term] of Object.entries(terms)) {
      const found = transcript.includes(normalize(term));
      if (!found) missed.push(category);
      for (const count of [
        summary.overall,
        (summary.channels[channel] ??= {}),
        (summary.categories[category] ??= {}),
      ]) {
        count.hits = (count.hits ?? 0) + Number(found);
        count.total = (count.total ?? 0) + 1;
      }
    }
    summary.clips++;
    if (missed.length) summary.misses.push({ id, missed });
    else summary.complete++;
  }
  return report;
}

export function channelPcm(stereo, { channel, startMs, endMs }) {
  const start = startMs * 16;
  const end = endMs * 16;
  if (
    !['ground', 'tower'].includes(channel) ||
    start < 0 ||
    end <= start ||
    end * 4 > stereo.length
  )
    throw new Error('Invalid stereo clip');
  const mono = Buffer.alloc((end - start) * 2);
  for (let i = start; i < end; i++)
    mono.writeInt16LE(
      stereo.readInt16LE(4 * i + (channel === 'ground' ? 0 : 2)),
      (i - start) * 2,
    );
  return mono;
}

function extract(file, directory) {
  const input = readFileSync(file);
  if (createHash('sha256').update(input).digest('hex') !== recordingSha256)
    throw new Error('The file does not match the KSFO reference recording');
  const stereo = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', 'pipe:0', '-ar', '16000', '-f', 's16le', 'pipe:1'],
    {
      input,
      maxBuffer: 128 * 1024 ** 2,
    },
  );
  return clips.map((clip) => {
    const path = join(directory, clip.id + '.wav');
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-n',
        '-f',
        's16le',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-i',
        'pipe:0',
        path,
      ],
      { input: channelPcm(stereo, clip) },
    );
    return path;
  });
}

// Use the checked-in windows and term text even for an imported review.
// Partial reviews are provisional. Disputed clips need a new reference.
export function reviewedClips(review) {
  if (
    review?.recordingSha256 !== recordingSha256 ||
    !Array.isArray(review.clips) ||
    review.clips.length !== clips.length
  )
    throw new Error('Wrong recording or incomplete review');
  const excluded = [];
  const references = [];
  for (const [index, clip] of clips.entries()) {
    const record = review.clips[index];
    if (
      !record ||
      ['id', 'channel', 'startMs', 'endMs'].some(
        (key) => record[key] !== clip[key],
      ) ||
      JSON.stringify(record.terms) !== JSON.stringify(clip.terms)
    )
      throw new Error('Review does not match ' + clip.id);
    const ratings = Object.keys(clip.terms).map(
      (key) => record.review?.terms?.[key] ?? '',
    );
    if (
      ratings.some((x) => !['', 'correct', 'incorrect', 'unclear'].includes(x))
    )
      throw new Error('Unexpected review rating for ' + clip.id);
    if (ratings.some((x) => x === 'incorrect' || x === 'unclear'))
      excluded.push(clip.id);
    else
      references.push(
        ratings.every((x) => x === 'correct')
          ? { ...clip, status: 'verified' }
          : clip,
      );
  }
  return { references, excluded };
}

function evaluate(directory, review) {
  const predictions = new Map(
    clips.map(({ id }) => [
      id,
      readFileSync(join(directory, id + '.txt'), 'utf8'),
    ]),
  );
  const { references, excluded } = review ?? { references: clips };
  console.log(
    JSON.stringify({ ...score(references, predictions), excluded }, null, 2),
  );
}

function baseline(file, model, review) {
  const directory = mkdtempSync(join(tmpdir(), 'ksfo-asr-'));
  try {
    const audio = extract(file, directory);
    execFileSync(
      'whisper-ctranslate2',
      [
        '--model_directory',
        resolve(model),
        '--local_files_only',
        'True',
        '--output_dir',
        directory,
        '--output_format',
        'txt',
        '--device',
        'cpu',
        '--compute_type',
        'int8',
        '--threads',
        '1',
        '--beam_size',
        '1',
        '--language',
        'en',
        '--temperature_increment_on_fallback',
        'None',
        '--condition_on_previous_text',
        'False',
        '--no_repeat_ngram_size',
        '5',
        '--batched',
        'False',
        ...audio,
      ],
      {
        env: {
          ...process.env,
          HF_HUB_OFFLINE: '1',
          OMP_NUM_THREADS: '1',
          OPENBLAS_NUM_THREADS: '1',
        },
        stdio: ['ignore', 'ignore', 'inherit'],
      },
    );
    evaluate(directory, review);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const args = process.argv.slice(2);
  let review;
  if (args.at(-2) === '--review') {
    const [, path] = args.splice(-2);
    review = reviewedClips(JSON.parse(readFileSync(path, 'utf8')));
  }
  const [command, input, output] = args;
  if (command === 'baseline' && input && output)
    baseline(input, output, review);
  else if (command === 'extract' && input && output) {
    mkdirSync(output, { mode: 0o700 });
    extract(input, resolve(output));
  } else if (command === 'score' && input && !output) evaluate(input, review);
  else
    throw new Error(
      'Use baseline RECORDING MODEL_DIR, extract RECORDING NEW_DIR or score TXT_DIR',
    );
}
