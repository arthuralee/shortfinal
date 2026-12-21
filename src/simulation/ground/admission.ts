import type { TrafficSeed } from '../types.ts';

// Queues are replaced on admission. Index due entries without assuming
// chronological input or moving a blocked flight behind its neighbours.
export function createAdmissions() {
  const index = new WeakMap<
    TrafficSeed[],
    { at: number; next: number; waiting: TrafficSeed[] }
  >();
  return (
    queue: TrafficSeed[],
    now: number,
    blocked: (seed: TrafficSeed) => boolean,
  ) => {
    const saved = index.get(queue);
    if (saved && now >= saved.at && now < saved.next) {
      if (!saved.waiting.length) return queue;
      const admitted = new Set<TrafficSeed>();
      for (const seed of saved.waiting) if (!blocked(seed)) admitted.add(seed);
      if (!admitted.size) return queue;
      const rest = queue.filter((seed) => !admitted.has(seed));
      index.set(rest, {
        at: now,
        next: saved.next,
        waiting: saved.waiting.filter((seed) => !admitted.has(seed)),
      });
      return rest;
    }
    let next = Infinity;
    const waiting: TrafficSeed[] = [];
    const rest = queue.filter((seed) => {
      if (seed[2] > now) {
        next = Math.min(next, seed[2]);
        return true;
      }
      if (!blocked(seed)) return false;
      waiting.push(seed);
      return true;
    });
    index.set(rest, { at: now, next, waiting });
    return rest;
  };
}
