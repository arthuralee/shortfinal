import { responseUsage } from '../http.ts';
import { canPlayPcm } from '../playback/pcm.ts';
import type { RadioCue, RadioMetric } from '../types.ts';
import { requestReadback, type ReadbackResult } from './readback-api.ts';
import type { ReadbackPcm } from './readback-pcm.ts';

type Timer = ReturnType<typeof setTimeout> | number;

export interface ReadbackWork {
  key: string | null;
  controller?: AbortController;
  timer?: Timer;
  users: number;
  pcm?: ReadbackPcm;
  pcmReadyAt?: number;
  result?: ReadbackResult;
}

export function readbackKey(q: RadioCue) {
  if (q.dialogue || !q.id) return null;
  return JSON.stringify([
    q.scenario,
    q.station ?? '',
    q.id,
    q.radio ?? q.action ?? '',
    q.actions ?? [],
    q.exitRefusal ?? null,
    q.rwy ?? '',
    q.destination ?? '',
    q.trafficId ?? '',
    q.yieldAt ?? '',
    q.departureEntry ?? '',
    q.holdRunway ?? '',
    q.crossingRunways ?? [],
    q.cause ?? '',
    q.phrasing ?? '',
    q.position ?? '',
  ]);
}

export function createReadbacks({
  api,
  onMetric,
  onProgress,
  onComplete,
}: {
  api: string;
  onMetric?: RadioMetric;
  onProgress(work: ReadbackWork): void;
  onComplete(work: ReadbackWork, cue: RadioCue, result: ReadbackResult): void;
}) {
  const pending = new Set<ReadbackWork>();
  const inFlight = new Map<string, ReadbackWork>();
  const cache = new Map<string, { result: ReadbackResult; scenario: string }>();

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
      return {
        key,
        users: 1,
        result: cached.result,
        pcm: cached.result.pcm,
        pcmReadyAt: cached.result.pcm ? performance.now() : undefined,
      };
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
      if (result.pcm) {
        work.pcm = result.pcm;
        work.pcmReadyAt ??= performance.now();
      }
      if (
        key &&
        !result.failure &&
        (result.pcm?.complete ||
          (result.wav &&
            result.wav.byteLength > 44 &&
            result.wav.byteLength <= 720000))
      ) {
        cache.set(key, { result, scenario: cue.scenario });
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
    void requestReadback(
      cue,
      controller.signal,
      api,
      (headers) => {
        if (epoch !== metricEpoch) return;
        onMetric?.('radio_response');
        for (const [name, amount] of Object.entries(responseUsage(headers)))
          onMetric?.(name, amount);
      },
      (pcm) => {
        if (!pending.has(work)) return;
        work.pcm = pcm;
        if (!canPlayPcm(pcm)) return;
        work.pcmReadyAt ??= performance.now();
        onProgress(work);
      },
    ).then(complete, () => complete({ failure: 'provider_connection_failed' }));
    return work;
  }

  return {
    acquire,
    release,
    resetMetrics: () => metricEpoch++,
    clearCache: () => cache.clear(),
    hasCache: (scenario: string) =>
      [...cache.values()].some((entry) => entry.scenario === scenario),
    hasReusable: (key: string) => cache.has(key) || inFlight.has(key),
    canRequest: () => pending.size < 2,
    invalidate(key: string | null, wav: ArrayBuffer) {
      if (key && cache.get(key)?.result.wav === wav) cache.delete(key);
    },
  };
}
