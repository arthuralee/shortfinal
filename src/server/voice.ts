import { readbackResponse } from './readback-response.ts';
import { acceptLiveMic, radioFeatures } from './realtime.ts';
import {
  radioCallPattern,
  radioPerformance,
  sayCall,
} from '../radio/phraseology/radio-performance.ts';
import missions from '#content/radio';
import type { RadioEnv } from './env.ts';
import {
  createOpenAIRadio,
  providerErrorCode,
  speakModel,
  realtimePilotModel,
  realtimeControllerModel,
  liveTranscribeModel,
  serveLiveTranscription,
  towerVocabulary,
  transcribeModel,
} from './providers/openai/radio.ts';
import { authorizeCue, clearanceStatus, dialogueRequest } from './radio-cue.ts';
import { readLimited, readRadioUpload } from './radio-input.ts';
import { RadioUsage } from './radio-usage.ts';

export { authorizeCue } from './radio-cue.ts';
export { wav } from './providers/openai/wav.ts';

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function json(body: unknown, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...headers, ...extraHeaders },
  });
}

function checkRadioRequest(
  req: Request,
  url: URL,
  key: string,
  features: ReturnType<typeof radioFeatures>,
  live: boolean,
) {
  const enabled = key.length > 0;
  const keyFormatOK = /^[\x21-\x7e]+$/.test(key) && !/["'=]/.test(key);
  if (url.pathname === '/api/radio/status' && req.method === 'GET')
    return json({
      enabled,
      transcription: features.liveTranscription
        ? liveTranscribeModel
        : transcribeModel,
      voice: features.realtimeVoice ? realtimePilotModel : speakModel,
      controllerVoice: features.realtimeVoice
        ? realtimeControllerModel
        : speakModel,
      ...features,
    });
  if (
    live &&
    (!features.liveTranscription ||
      req.method !== 'GET' ||
      req.headers.get('upgrade')?.toLowerCase() !== 'websocket')
  )
    return json({ code: 'live_unavailable' }, 400);
  if (!live && req.method !== 'POST')
    return json({ error: 'Unsupported request' }, 405);
  if (
    req.headers.get('origin') !== url.origin ||
    req.headers.get('sec-fetch-site') === 'cross-site'
  )
    return json({ error: 'Same-site requests only.' }, 403);
  if (!enabled)
    return json(
      { error: 'OpenAI is not configured.', code: 'missing_key' },
      503,
    );
  if (!keyFormatOK)
    return json(
      {
        error: 'The OpenAI secret must contain only the key.',
        code: 'provider_key_format',
      },
      503,
    );
}

async function dialogueResponse(
  req: Request,
  provider: ReturnType<typeof createOpenAIRadio>,
  usage: RadioUsage,
) {
  let request: ReturnType<typeof dialogueRequest>;
  try {
    request = dialogueRequest(JSON.parse(await readLimited(req, 2048)));
  } catch {
    return json({ code: 'invalid_dialogue' }, 422);
  }
  if (!request) return json({ code: 'invalid_dialogue' }, 422);
  const reply =
    clearanceStatus(request) ?? (await provider.generateReply(request.context));
  if (reply.kind === 'command')
    return json(
      {
        instruction: reply.instruction,
        ...(reply.advisories.length ? { advisories: reply.advisories } : {}),
      },
      200,
      usage.headers(),
    );
  const words = (reply.kind === 'question' ? reply.answer : 'Say again')
    .replace(radioCallPattern(request.callsign), '')
    .replace(/\s+/g, ' ')
    .replace(/^[,.? ]+|[,.? ]+$/g, '');
  const text = (words || 'Say again') + ', ' + sayCall(request.callsign) + '.';
  if (request.textOnly) return json({ text }, 200, usage.headers());
  try {
    const audio = await provider.synthesize({
      ...radioPerformance(text, words.toLowerCase()),
      voice: request.voice,
      crew: request.crew,
      readbackContext: { callsign: request.callsign },
    });
    return new Response(audio, {
      headers: {
        ...headers,
        ...usage.headers(),
        'Content-Type': 'audio/wav',
        'X-Pilot-Reply': encodeURIComponent(text),
      },
    });
  } catch (error) {
    return json({ text, code: providerErrorCode(error) }, 200, usage.headers());
  }
}

function uploadPrompt(req: Request) {
  const scenario = req.headers.get('X-Short-Final-Scenario');
  const mission = scenario && missions.get(scenario);
  if (!mission) return json({ code: 'invalid_scenario' }, 422);
  const prompt = towerVocabulary(
    mission,
    req.headers.get('X-Short-Final-Roster') ?? undefined,
  );
  if (!prompt) return json({ code: 'invalid_roster' }, 422);
  return prompt;
}

export async function voiceAPI(
  req: Request,
  env: RadioEnv,
  owner = req.headers.get('oai-authenticated-user-id'),
) {
  const url = new URL(req.url);
  if (!owner) return json({ error: 'Sign in to use this private radio.' }, 401);
  const key = String(env.OPENAI_API_KEY ?? '').trim();
  const features = radioFeatures(env);
  const live = url.pathname === '/api/radio/live';
  const response = checkRadioRequest(req, url, key, features, live);
  if (response) return response;
  const player = [
    ...new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode('short-final:' + owner),
      ),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const usage = new RadioUsage(env.RADIO_PRICE_USD);
  if (live)
    return acceptLiveMic(env, (socket) =>
      serveLiveTranscription(socket, {
        env,
        key,
        player,
        signal: req.signal,
        usage,
      }),
    );
  const billedJson = (body: unknown, status = 200) =>
    json(body, status, usage.headers());
  const provider = createOpenAIRadio({
    env,
    key,
    player,
    signal: req.signal,
    usage,
  });
  const isJson = req.headers
    .get('content-type')
    ?.startsWith('application/json');
  let streamOwnsUsage = false;

  try {
    if (url.pathname === '/api/radio/reply') {
      if (!isJson) return json({ error: 'Expected JSON.' }, 415);
      return await dialogueResponse(req, provider, usage);
    }
    if (url.pathname === '/api/radio/transcribe') {
      const upload = await readRadioUpload(req);
      if ('code' in upload) return json({ code: upload.code }, upload.status);
      const prompt = uploadPrompt(req);
      if (prompt instanceof Response) return prompt;
      const streaming = req.headers
        .get('accept')
        ?.split(',')
        .some((format) => format.trim() === 'text/event-stream');
      const result = await provider.transcribe(upload, prompt, !!streaming);
      if ('stream' in result) {
        const response = new Response(result.stream, {
          headers: {
            ...headers,
            ...usage.headers(true),
            'Content-Type': 'text/event-stream',
            'X-Accel-Buffering': 'no',
          },
        });
        streamOwnsUsage = true;
        return response;
      }
      return billedJson(result, 'code' in result ? 502 : 200);
    }
    if (url.pathname === '/api/radio/readback') {
      if (!isJson) return json({ error: 'Expected JSON.' }, 415);
      const cue = JSON.parse(await readLimited(req, 1024));
      const line = authorizeCue(cue);
      if (!line) {
        if (typeof cue?.text === 'string' && Number.isInteger(cue?.voiceIndex))
          return json(
            {
              code: 'refresh_tower',
              error: 'Reload the tower to get the new radio.',
            },
            409,
          );
        return json(
          { code: 'invalid_cue', error: 'Not an approved radio cue.' },
          422,
        );
      }
      const audio = await provider.synthesize(line);
      return readbackResponse(
        audio,
        {
          ...headers,
          ...usage.headers(),
          'X-Radio-Voice-Model': provider.speechModel,
        },
        req.headers.get('accept'),
        features.streamPlayback,
      );
    }
  } catch (error) {
    const code = providerErrorCode(error);
    if (code === 'radio_budget_exhausted' || code === 'radio_busy')
      return billedJson({ error: 'Radio allowance unavailable.', code }, 429);
    if (code === 'radio_budget_unavailable')
      return billedJson({ error: 'Radio allowance unavailable.', code }, 503);
    return billedJson({ error: 'OpenAI radio failed.', code }, 502);
  } finally {
    if (!streamOwnsUsage) usage.log();
  }
  return json({ error: 'Not found' }, 404);
}
