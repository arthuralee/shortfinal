import type { GroundNetwork } from './types.ts';

// Only explicit turns are traversable. A queue may have multiple entrances,
// even partway down its length. Never continue past the first authorized join.
export function createTaxiRouting(
  network: GroundNetwork,
  directions: string[],
) {
  const { turns, segments, taxiways } = network;
  const incoming = new Map<string, string[]>();
  for (const [from, exits] of Object.entries(turns))
    for (const to of exits) {
      const entries = incoming.get(to) ?? [];
      entries.push(from);
      incoming.set(to, entries);
    }
  const validName = (name: string) => /^[A-Z]+\d*$/.test(name);
  for (const [runway, names] of Object.entries(network.queueExtensions ?? {}))
    if (!directions.includes(runway) || !names.every(validName))
      throw new Error('Invalid queue extension for ' + runway);
  for (const [runway, name] of Object.entries(network.queueTaxiways ?? {}))
    if (!directions.includes(runway) || !validName(name))
      throw new Error('Invalid queue taxiway for ' + runway);
  for (const [id, names] of Object.entries(taxiways ?? {}))
    if (!Object.hasOwn(segments, id) || !names.every(validName))
      throw new Error('Invalid taxiway designation on ' + id);

  const parking = new Set(Object.values(network.stands).map((s) => s.parking));
  const ends = new Map(
    Object.entries(segments).map(([id, points]) => [
      id,
      points.at(-1)!.join(','),
    ]),
  );
  function paths(starts: string[], entries: string[], arrival = false) {
    const targets = new Set(entries);
    const reachable = new Set(entries);
    for (const id of reachable) {
      if (!ends.has(id)) throw new Error('Unknown taxi destination ' + id);
      for (const before of incoming.get(id) ?? []) reachable.add(before);
    }
    const results: string[][] = [];
    const path: string[] = [];
    const visited = new Set<string>();
    function walk(id: string) {
      const end = ends.get(id)!;
      if (
        !reachable.has(id) ||
        visited.has(end) ||
        (parking.has(id) && !targets.has(id))
      )
        return;
      if (arrival && network.crossings?.[id]) return;
      visited.add(end);
      path.push(id);
      if (targets.has(id)) results.push([...path]);
      else for (const next of turns[id] ?? []) walk(next);
      path.pop();
      visited.delete(end);
    }
    for (const start of starts) {
      if (!ends.has(start)) throw new Error('Unknown taxi origin ' + start);
      const origin = segments[start][0].join(',');
      visited.add(origin);
      walk(start);
      visited.delete(origin);
    }
    return results;
  }

  function label(path: string[], runway?: string, entry?: string) {
    if (!taxiways) return;
    const ordered: string[] = [];
    for (const id of path) {
      const names = taxiways[id];
      if (!names) throw new Error('Missing taxiway designations on ' + id);
      for (const name of names) if (ordered.at(-1) !== name) ordered.push(name);
    }
    for (const name of (runway && network.queueExtensions?.[runway]) || [])
      if (ordered.at(-1) !== name) ordered.push(name);
    if (entry && ordered.at(-1) !== entry) ordered.push(entry);
    if (!ordered.length)
      throw new Error('Unnamed taxi route via ' + path.join(', '));
    return ordered.join(' ');
  }
  function routes(
    starts: string[],
    entries: string[],
    runway?: string,
    entry?: string,
  ) {
    const alternatives = paths(starts, entries, runway === undefined);
    if ((entry || alternatives.length > 1) && !taxiways)
      throw new Error('Missing taxiway designations for alternate routes');
    const seen = new Set<string>();
    return alternatives.map((segments) => {
      const name = label(segments, runway, entry);
      if (name && seen.has(name))
        throw new Error(
          'Ambiguous taxi route from ' +
            starts +
            ' to ' +
            entries +
            ': ' +
            name,
        );
      if (name) seen.add(name);
      return { segments, ...(name ? { label: name } : {}) };
    });
  }
  return { routes };
}
