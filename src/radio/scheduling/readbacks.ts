import { responseUsage } from '../http.ts';
import type { RadioCue, RadioMetric } from '../types.ts';
import { requestReadback, type ReadbackResult } from './readback-api.ts';

type Timer = ReturnType<typeof setTimeout> | number;

export interface ReadbackWork {
  key: string | null;
  controller?: AbortController;
  timer?: Timer;
  users: number;
  result?: ReadbackResult;
}

export function readbackKey(q: RadioCue) {
  if (q.dialogue || !q.id) return null;
  return JSON.stringify([
    q.scenario ?? '',
    q.station ?? '',
    q.id,
    q.radio ?? q.action ?? '',
    q.actions ?? [],
    q.rwy ?? '',
    q.holdRunway ?? '',
    q.cause ?? '',
    q.lead ?? '',
    q.taxiTo ?? '',
  ]);
}

export function createReadbacks({
  api,
  onMetric,
  onComplete,
}: {
  api: string;
  onMetric?: RadioMetric;
  onComplete(work: ReadbackWork, cue: RadioCue, result: ReadbackResult): void;
}) {
  const pending = new Set<ReadbackWork>();
  const inFlight = new Map<string, ReadbackWork>();
  const cache = new Map<string, { wav: ArrayBuffer; scenario?: string }>();

  function retire(work: ReadbackWork) {
    clearTimeout(work.timer);
    pending.delete(work);
    if (work.key && inFlight.get(work.key) === work) inFlight.delete(work.key);
  }

  function release(work?: ReadbackWork) {
    if (!work || --work.users || work.result) return;
    retire(work);
    work.controller?.abort();
  }

  function acquire(cue: RadioCue, key: string | null, allowRequest = true) {
    const cached = key ? cache.get(key) : undefined;
    if (cached) {
      onMetric?.('readback_cache_hit');
      return { key, users: 1, result: { wav: cached.wav } };
    }
    const existing = key ? inFlight.get(key) : undefined;
    if (existing) {
      existing.users++;
      onMetric?.('readback_inflight_hit');
      return existing;
    }
    if (!allowRequest || pending.size >= 2) return;
    return start(cue, key);
  }

  let metricEpoch = 0;
  function start(cue: RadioCue, key: string | null): ReadbackWork {
    const epoch = metricEpoch;
    const controller = new AbortController();
    const work: ReadbackWork = { key, controller, users: 1 };
    pending.add(work);
    if (key) inFlight.set(key, work);
    function complete(result: ReadbackResult) {
      if (!pending.has(work)) return;
      retire(work);
      work.result = result;
      if (
        key &&
        !result.failure &&
        result.wav &&
        result.wav.byteLength > 44 &&
        result.wav.byteLength <= 720000
      ) {
        cache.set(key, { wav: result.wav, scenario: cue.scenario });
        if (cache.size > 24) {
          const oldest = cache.keys().next().value;
          if (oldest) cache.delete(oldest);
        }
      }
      onComplete(work, cue, result);
    }
    work.timer = setTimeout(
      () => {
        controller.abort();
        complete({ failure: 'provider_timeout' });
      },
      cue.dialogue ? 14500 : 9500,
    );
    onMetric?.('radio_request');
    void requestReadback(cue, controller.signal, api, (headers) => {
      if (epoch !== metricEpoch) return;
      onMetric?.('radio_response');
      for (const [name, amount] of Object.entries(responseUsage(headers)))
        onMetric?.(name, amount);
    }).then(complete, () =>
      complete({ failure: 'provider_connection_failed' }),
    );
    return work;
  }

  return {
    acquire,
    release,
    resetMetrics: () => metricEpoch++,
    clearCache: () => cache.clear(),
    hasCache: (scenario?: string) =>
      [...cache.values()].some(
        (entry) => !scenario || entry.scenario === scenario,
      ),
    hasReusable: (key: string) => cache.has(key) || inFlight.has(key),
    canRequest: () => pending.size < 2,
    invalidate(key: string | null, wav: ArrayBuffer) {
      if (key && cache.get(key)?.wav === wav) cache.delete(key);
    },
  };
}
