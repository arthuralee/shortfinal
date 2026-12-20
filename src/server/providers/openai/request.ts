import type { RadioEnv } from '../../env.ts';
import { reserveRadio, type RadioKind } from '../../radio-budget.ts';
import {
  meterTranscription,
  type RadioAttempt,
  type RadioUsage,
} from '../../radio-usage.ts';

const endpoint = 'https://api.openai.com/v1';
const paths: Record<RadioKind, string> = {
  transcription: '/audio/transcriptions',
  dialogue: '/chat/completions',
  synthesis: '/chat/completions',
};

export class VoiceError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}
function transport(err: unknown) {
  const name = err instanceof Error ? err.name : '',
    message = err instanceof Error ? err.message.toLowerCase() : '';
  return new VoiceError(
    name === 'TimeoutError' || name === 'AbortError'
      ? 'provider_timeout'
      : /restrict|not allowed|disallow|blocked|forbidden|denied|network polic/.test(
            message,
          )
        ? 'provider_egress_blocked'
        : /abortsignal|not a function/.test(message)
          ? 'worker_runtime_unsupported'
          : /header value|invalid header|bytestring/.test(message)
            ? 'provider_request_headers_invalid'
            : /dns|enotfound|eai_again|resolve hostname|name resolution/.test(
                  message,
                )
              ? 'provider_dns_failed'
              : /certificate|\btls\b|\bssl\b/.test(message)
                ? 'provider_tls_failed'
                : 'provider_connection_failed',
  );
}
// An unauthenticated GET distinguishes host reachability from an authenticated
// POST failure. Never send the key, user audio or radio text in this probe.
async function diagnoseOpenAIConnection() {
  try {
    const probe = await fetch(endpoint + '/models', {
      redirect: 'manual',
      signal: AbortSignal.timeout(1600),
    });
    const code =
      probe.status === 401 || probe.headers.has('x-request-id')
        ? 'provider_post_failed'
        : probe.status >= 300 && probe.status < 400
          ? 'provider_unexpected_redirect'
          : 'provider_probe_http_' + probe.status;
    try {
      await probe.body?.cancel();
    } catch {}
    return new VoiceError(code);
  } catch (e) {
    const checked = transport(e);
    return checked.code === 'provider_connection_failed'
      ? new VoiceError('provider_host_unreachable')
      : checked.code === 'provider_timeout'
        ? new VoiceError('provider_probe_timeout')
        : checked;
  }
}
async function openai(path: string, init: RequestInit) {
  let r;
  try {
    r = await fetch(endpoint + path, init);
  } catch (e) {
    const failure = transport(e);
    if (failure.code === 'provider_connection_failed')
      throw await diagnoseOpenAIConnection();
    throw failure;
  }
  if (r.ok) return r;
  if (r.status >= 300 && r.status < 400) {
    try {
      await r.body?.cancel();
    } catch {}
    throw new VoiceError('provider_unexpected_redirect');
  }
  let type;
  try {
    type = (await r.json()).error?.code;
  } catch {}
  throw new VoiceError(
    r.status === 401
      ? 'provider_key_rejected'
      : type === 'insufficient_quota'
        ? 'provider_quota'
        : r.status === 429
          ? 'provider_rate_limit'
          : r.status === 403 || r.status === 404
            ? 'provider_model_access'
            : r.status === 400
              ? 'provider_request_rejected'
              : 'provider_http_' + r.status,
  );
}

export function providerErrorCode(error: unknown) {
  return (error instanceof VoiceError ? error : transport(error)).code;
}

interface OpenAIRequestOptions {
  key: string;
  player: string;
  signal: AbortSignal;
  env: RadioEnv;
  usage: RadioUsage;
}

type Consume<T> = (response: Response, attempt: RadioAttempt) => Promise<T>;

interface StreamResult {
  stream: ReadableStream<Uint8Array>;
}

export type PaidRadioRequest = ReturnType<typeof createOpenAIRequest>;

export function createOpenAIRequest({
  key,
  player,
  signal,
  env,
  usage,
}: OpenAIRequestOptions) {
  async function request<T>(
    operation: RadioKind,
    body: string | FormData,
    timeout: number,
    consume: Consume<T>,
  ): Promise<T>;
  async function request<T>(
    operation: 'transcription',
    body: FormData,
    timeout: number,
    consume: Consume<T>,
    allowStream: boolean,
  ): Promise<T | StreamResult>;
  async function request<T>(
    operation: RadioKind,
    body: string | FormData,
    timeout: number,
    consume: Consume<T>,
    allowStream = false,
  ): Promise<T | StreamResult> {
    signal.throwIfAborted();
    const lease = await reserveRadio(env, player, operation);
    if ('code' in lease) throw new VoiceError(lease.code);
    let attempt: RadioAttempt | undefined;
    let streamOwnsLease = false;
    try {
      signal.throwIfAborted();
      attempt = usage.start(operation);
      const response = await openai(paths[operation], {
        method: 'POST',
        headers: {
          ...(typeof body === 'string'
            ? { 'Content-Type': 'application/json' }
            : {}),
          Authorization: 'Bearer ' + key,
          'OpenAI-Safety-Identifier': player,
        },
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        body,
      });
      if (
        operation === 'transcription' &&
        allowStream &&
        response.body &&
        response.headers.get('content-type')?.includes('text/event-stream')
      ) {
        const stream = meterTranscription(
          response.body,
          usage,
          attempt,
          lease.release,
        );
        streamOwnsLease = true;
        return { stream };
      }
      return await consume(response, attempt);
    } catch (error) {
      if (attempt) attempt.failed = true;
      throw error;
    } finally {
      if (!streamOwnsLease) await lease.release();
    }
  }
  return request;
}
