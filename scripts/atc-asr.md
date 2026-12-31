# Offline KSFO speech recognition benchmark

Use the original `KSFO-Gnd-Twr-Dec-27-2026-0430Z.mp3` with permission.
The script checks its SHA-256 before extraction. Keep audio, model weights
and predictions outside the repository. No OpenAI key is needed.

## Run locally

Use Node 24 and FFmpeg. For the built-in baseline, put `whisper-ctranslate2`
on PATH and supply a local CTranslate2 model directory containing the
model and tokenizer. Downloads are disabled. Temporary clips and text are
removed when the command returns.

```sh
node scripts/atc-asr.mjs baseline "$RECORDING" "$MODEL_DIR" > /tmp/ksfo-result.json
node --test scripts/__tests__/atc-asr.test.mjs
```

To compare another local decoder, extract to a new private directory.
Run the decoder on each WAV independently. Write one UTF-8 text file per
clip under the same stem, e.g. `tower-2840.txt`. A missing file fails the
run. An empty file counts as a miss for every term in that clip.

```sh
node scripts/atc-asr.mjs extract "$RECORDING" "$CLIPS_DIR"
# Run your offline decoder here, writing its text files to "$PREDICTIONS_DIR".
node scripts/atc-asr.mjs score "$PREDICTIONS_DIR"
```

## Checking the suggested terms

In the private KSFO clip review page, select Ground or Tower, listen at
normal or reduced speed and mark each term. Export the JSON before closing.
Append `--review /path/to/ksfo-clip-review.json` to either the score or
baseline command. An entirely confirmed clip moves to the verified group.
An unfinished clip stays provisional. A clip containing an incorrect or
unclear term is listed under `excluded` until its reference is corrected.
Notes are for manual review. They never replace a term automatically.

## Reading results

[data/ksfo-asr.mjs](data/ksfo-asr.mjs) gives start and exclusive end times
in milliseconds. Ground uses the left channel and Tower the right. Each
16 kHz mono clip may include more than one speaker. Expect only the listed
fragments. We selected terms that recurred across local Whisper decodes,
including grouped audio and individual clips, using base.en and small.en.
A term repeated by related models can still be wrong. All current labels
are **provisional**. Verify every listed term against the audio before
setting a clip's fifth argument to `'verified'`. The two groups score separately.

A hit requires the complete contiguous term in order, with equivalent
spellings and number formats such as `Alfa`, `Alpha`, `28L` and `two eight left`.
Commas separate adjacent number groups. `complete` counts clips with every
listed term present. Inspect changed misses by clip ID and category, even
when totals stay flat. Extra speech, contradictions and words outside the
selected terms are unscored. Results measure fragment recall only. They
cannot establish full word error rate, command acceptance or safety.

The local CPU baseline used whisper-ctranslate2 0.5.9, faster-whisper 1.2.1,
CTranslate2 4.9.5 and Whisper base.en with int8 computation, greedy decoding
and no prompt. The model.bin SHA-256 was
`2a166925539a16005f14ff328359f9b9adb9dc4fb631bb3b227526862e93e2ef`.

| Provisional sample | Hits | Terms |
| --- | ---: | ---: |
| Ground | 18 | 28 |
| Tower | 14 | 22 |
| Total | 32 | 50 |

The baseline recovered all listed terms in 12 of 28 clips. It missed
“hold short” in three related Tower clips. These clips share an exchange,
and the models helped select the terms. Use changes as review prompts
and avoid generalizing this sample to other airports or live microphones.
