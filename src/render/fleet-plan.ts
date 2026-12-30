import type { Appearance } from '../aircraft/catalog.ts';
import type { Mission } from '../scenarios/scenario.ts';

// A time horizon follows simulation speed. Only the first use of a paint
// matters, even when a full-day shift contains thousands of movements.
export function createFleetPlan(
  mission: Pick<Mission, 'seeds'> & {
    fleet: Record<string, { appearance?: Appearance }>;
  },
  fetchModel: (appearance: Appearance) => Promise<unknown>,
) {
  const first = new Map<string, { due: number; asset: Appearance }>();
  for (const [id, , due] of mission.seeds) {
    const asset = mission.fleet[id]?.appearance;
    if (!asset) continue;
    const key = asset.equipment + '/' + (asset.livery ?? '');
    if ((first.get(key)?.due ?? Infinity) > due) first.set(key, { asset, due });
  }
  const plan = [...first.values()].sort((a, b) => a.due - b.due);
  let next = 0,
    active = 0,
    until = -1,
    closed = false;
  function pump() {
    while (
      !closed &&
      active < 2 &&
      next < plan.length &&
      plan[next]!.due <= until
    ) {
      const { asset } = plan[next++]!;
      active++;
      void fetchModel(asset).then(settled, settled);
    }
  }
  function settled() {
    active--;
    pump();
  }
  return {
    advance(seconds: number) {
      if (closed) return;
      if (seconds + 120 < until) next = 0;
      until = seconds + 120;
      pump();
    },
    close() {
      closed = true;
    },
  };
}

export function limitRequests(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function run<T>(work: () => Promise<T>) {
    if (active >= limit)
      await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
