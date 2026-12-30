import type { RadioKind } from './radio-budget.ts';

interface ProviderUsage {
  seconds?: number;
  input_tokens?: number;
  output_tokens?: number;
  input_token_details?: { audio_tokens?: number; text_tokens?: number };
  prompt_tokens?: number;
  completion_tokens?: number;
  output_token_details?: { audio_tokens?: number; text_tokens?: number };
  prompt_tokens_details?: { audio_tokens?: number };
  completion_tokens_details?: { audio_tokens?: number };
}

type Quantities = {
  inputTokens?: number;
  outputTokens?: number;
  audioInputTokens?: number;
  audioOutputTokens?: number;
  micSeconds?: number;
  speechSeconds?: number;
};

type RateUnit =
  | 'inputMillion'
  | 'outputMillion'
  | 'audioInputMillion'
  | 'audioOutputMillion'
  | 'micMinute'
  | 'speechMinute';

export type RealtimePriceGroup =
  'liveTranscription' | 'realtimeSynthesis' | 'realtimePilotSynthesis';
type PriceGroup = RadioKind | RealtimePriceGroup;
type Rates = Partial<Record<PriceGroup, Partial<Record<RateUnit, number>>>>;
type Summary = Quantities & {
  attempts: number;
  failures?: number;
  estimatedUsd?: number;
  unpricedAttempts?: number;
};

function boundedNumber(value: unknown, max: number) {
  return typeof value === 'number' && value >= 0 && value <= max
    ? value
    : undefined;
}

function tokens(value: unknown) {
  return Number.isSafeInteger(value)
    ? boundedNumber(value, 10_000_000)
    : undefined;
}

function modalityCount(
  total: number | undefined,
  audio: unknown,
  text?: unknown,
) {
  const audioCount = tokens(audio);
  if (audioCount !== undefined)
    return total === undefined || audioCount <= total ? audioCount : undefined;
  const textCount = tokens(text);
  if (total !== undefined && textCount !== undefined && textCount <= total)
    return total - textCount;
}

function add(
  total: Record<string, number | undefined>,
  values: Record<string, number | undefined>,
) {
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'number') total[key] = (total[key] ?? 0) + value;
  }
}

export class RadioAttempt {
  readonly operation: RadioKind;
  readonly quantities: Quantities = {};
  failed = false;

  readonly priceGroup: PriceGroup;
  constructor(operation: RadioKind, priceGroup: PriceGroup = operation) {
    this.priceGroup = priceGroup;
    this.operation = operation;
  }

  record(usage?: ProviderUsage, duration?: number) {
    const inputTokens = tokens(usage?.input_tokens ?? usage?.prompt_tokens);
    const outputTokens = tokens(
      usage?.output_tokens ?? usage?.completion_tokens,
    );
    Object.assign(this.quantities, {
      inputTokens,
      outputTokens,
      audioInputTokens: modalityCount(
        inputTokens,
        usage?.input_token_details?.audio_tokens ??
          usage?.prompt_tokens_details?.audio_tokens,
        usage?.input_token_details?.text_tokens,
      ),
      audioOutputTokens: modalityCount(
        outputTokens,
        usage?.output_token_details?.audio_tokens ??
          usage?.completion_tokens_details?.audio_tokens,
        usage?.output_token_details?.text_tokens,
      ),
    });
    if (this.operation === 'transcription')
      this.quantities.micSeconds = boundedNumber(
        usage?.seconds ?? duration,
        3600,
      );
  }

  estimate(rates: Rates): number | undefined {
    const price = (unit: RateUnit) =>
      boundedNumber(rates?.[this.priceGroup]?.[unit], 1_000_000);
    const {
      inputTokens,
      outputTokens,
      audioInputTokens,
      audioOutputTokens,
      micSeconds,
      speechSeconds,
    } = this.quantities;
    const minutes =
      this.operation === 'transcription'
        ? { seconds: micSeconds, rate: price('micMinute') }
        : { seconds: speechSeconds, rate: price('speechMinute') };
    if (minutes.seconds !== undefined && minutes.rate !== undefined)
      return (minutes.seconds * minutes.rate) / 60;

    const audioIn =
      audioInputTokens ?? (this.operation === 'transcription' ? undefined : 0);
    const audioOut =
      audioOutputTokens ?? (this.operation === 'synthesis' ? undefined : 0);
    if (
      inputTokens === undefined ||
      outputTokens === undefined ||
      audioIn === undefined ||
      audioOut === undefined
    )
      return;
    const quantities: [RateUnit, number][] = [
      ['inputMillion', inputTokens - audioIn],
      ['outputMillion', outputTokens - audioOut],
      ['audioInputMillion', audioIn],
      ['audioOutputMillion', audioOut],
    ];
    let dollars = 0;
    let configured = false;
    for (const [unit, quantity] of quantities) {
      const rate = price(unit);
      if (rate === undefined) {
        if (quantity) return;
        continue;
      }
      configured = true;
      dollars += (quantity * rate) / 1_000_000;
    }
    if (configured) return dollars;
  }
}

export class RadioUsage {
  readonly #attempts: RadioAttempt[] = [];
  readonly #rates: Rates;

  constructor(config: string | undefined) {
    this.#rates = {};
    if (!config || config.length > 4096) return;
    try {
      this.#rates = JSON.parse(config);
    } catch {}
  }

  start(operation: RadioKind, priceGroup: PriceGroup = operation) {
    const attempt = new RadioAttempt(operation, priceGroup);
    this.#attempts.push(attempt);
    return attempt;
  }

  #summaries() {
    const byKind: Partial<Record<RadioKind, Summary>> = {};
    for (const attempt of this.#attempts) {
      const estimate = attempt.estimate(this.#rates);
      const totals = (byKind[attempt.operation] ??= { attempts: 0 });
      add(totals, {
        ...attempt.quantities,
        attempts: 1,
        failures: attempt.failed ? 1 : undefined,
        estimatedUsd: estimate,
        unpricedAttempts: estimate === undefined ? 1 : undefined,
      });
    }
    return byKind;
  }

  headers(streaming = false): Record<string, string> {
    const result: Quantities &
      Partial<Record<RadioKind, number>> & {
        failures?: number;
        estimatedUsd?: number;
        unpricedAttempts?: number;
      } = {};
    for (const [operation, totals] of Object.entries(this.#summaries())) {
      const { attempts, ...counts } = totals;
      result[operation as RadioKind] = attempts;
      add(result, streaming ? { unpricedAttempts: attempts } : counts);
    }
    return this.#attempts.length
      ? { 'X-Radio-Usage': JSON.stringify(result) }
      : {};
  }

  log() {
    if (this.#attempts.length)
      console.info({
        event: 'radio_provider_usage',
        operations: this.#summaries(),
      });
  }

  pricedStream(attempt: RadioAttempt) {
    const estimatedUsd = attempt.estimate(this.#rates);
    if (estimatedUsd !== undefined)
      return { ...attempt.quantities, estimatedUsd };
  }
}

export function meterTranscription(
  body: ReadableStream<Uint8Array>,
  usage: RadioUsage,
  attempt: RadioAttempt,
  release: () => Promise<void>,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = '';
  let bytes = 0;
  let validFinal = false;
  let finished = false;

  function relay(
    chunk: Uint8Array,
    controller: ReadableStreamDefaultController<Uint8Array>,
  ) {
    bytes += chunk.byteLength;
    if (bytes > 64_000) {
      const seen = buffer + decoder.decode();
      buffer = '';
      if (seen) controller.enqueue(encoder.encode(seen));
      controller.enqueue(chunk);
      return true;
    }
    buffer += decoder.decode(chunk, { stream: true });
    let outgoing = '';
    for (let match; !validFinal && (match = /\r?\n\r?\n/.exec(buffer));) {
      let frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const lines = frame.split(/\r?\n/);
      const data = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      try {
        const event = JSON.parse(data);
        if (event?.type === 'transcript.text.done') {
          attempt.record(event.usage, event.duration);
          validFinal =
            typeof event.text === 'string' && event.text.length <= 600;
          const priced = validFinal && usage.pricedStream(attempt);
          if (priced || Object.hasOwn(event, 'radioUsage')) {
            delete event.radioUsage;
            if (priced) event.radioUsage = priced;
            frame = [
              ...lines.filter((line) => !line.startsWith('data:')),
              'data: ' + JSON.stringify(event),
            ].join('\n');
          }
        }
      } catch {}
      outgoing += frame + match[0];
    }
    if (validFinal) {
      outgoing += buffer;
      buffer = '';
    }
    if (!outgoing) return false;
    controller.enqueue(encoder.encode(outgoing));
    return true;
  }

  async function settle() {
    if (finished) return;
    finished = true;
    attempt.failed = !validFinal;
    usage.log();
    await release();
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!finished) {
          const { value, done } = await reader.read();
          if (finished) return;
          if (!done) {
            if (relay(value, controller)) return;
            continue;
          }
          const tail = buffer + decoder.decode();
          if (tail) controller.enqueue(encoder.encode(tail));
          reader.releaseLock();
          await settle();
          controller.close();
          return;
        }
      } catch (err) {
        if (!finished) reader.releaseLock();
        await settle();
        controller.error(err);
      }
    },
    async cancel(reason) {
      if (finished) return;
      const held = settle();
      try {
        await reader.cancel(reason);
      } finally {
        reader.releaseLock();
        await held;
      }
    },
  });
}
