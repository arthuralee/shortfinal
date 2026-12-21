type Sample = { x: number; z: number; distance: number };
const proximity = 25;

export function sampledPath(points: Sample[]) {
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity;
  for (const { x, z } of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { points, minX, maxX, minZ, maxZ };
}

// Reject disjoint corridors first. Among equal total distances, keep
// the first sample in path order so yielding decisions stay reproducible.
export function findMerge(
  a: ReturnType<typeof sampledPath>,
  b: ReturnType<typeof sampledPath>,
) {
  if (
    a.minX - b.maxX >= proximity ||
    b.minX - a.maxX >= proximity ||
    a.minZ - b.maxZ >= proximity ||
    b.minZ - a.maxZ >= proximity
  )
    return;
  let best = Infinity;
  let pair: [number, number] | undefined;
  for (const x of a.points) {
    if (x.distance >= best) break;
    for (const y of b.points) {
      const distance = x.distance + y.distance;
      if (distance >= best) break;
      if (Math.hypot(x.x - y.x, x.z - y.z) < proximity) {
        best = distance;
        pair = [x.distance, y.distance];
        break;
      }
    }
  }
  return pair;
}
