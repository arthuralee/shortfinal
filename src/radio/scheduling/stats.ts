export function createRadioStats(now = performance.now()) {
  const counters = new Map<string, number>();
  const timings: number[] = [];
  let resumed: number | null = now;
  let activeMs = 0;
  const count = (name: string) => counters.get(name) ?? 0;
  return {
    add(name: string, value = 1) {
      if (Number.isFinite(value) && value >= 0)
        counters.set(name, count(name) + value);
    },
    timing(ms: number) {
      if (Number.isFinite(ms) && ms >= 0) timings.push(ms);
    },
    pause(paused: boolean, time = performance.now()) {
      if (paused && resumed !== null) {
        activeMs += time - resumed;
        resumed = null;
      } else if (!paused && resumed === null) resumed = time;
    },
    summary(commands: number, time = performance.now()) {
      const hours =
        (activeMs + (resumed === null ? 0 : time - resumed)) / 3_600_000;
      const sorted = [...timings].sort((a, b) => a - b);
      const percentile = (p: number) =>
        sorted[Math.ceil(p * sorted.length) - 1];
      const attempts =
        count('synthesis') + count('dialogue') + count('transcription');
      const missing = Math.max(
        0,
        count('radio_request') - count('radio_response'),
      );
      const estimate =
        missing || count('unpricedAttempts') ? null : count('estimatedUsd');
      return {
        commands,
        hours,
        attempts,
        missing,
        count,
        estimate,
        hourly: hours && estimate !== null ? estimate / hours : null,
        samples: sorted.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
      };
    },
  };
}
