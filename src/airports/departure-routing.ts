import type { GroundNetwork } from './types.ts';

// Only explicit turns are traversable. A queue may have multiple entrances,
// even partway down its length. Never continue past the first authorized join.
export function departureRouting(network: GroundNetwork, directions: string[]) {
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

  function paths(pushback: string, entries: string[]) {
    const reachable = new Set(entries);
    for (const id of reachable) {
      if (!Object.hasOwn(segments, id))
        throw new Error('Unknown queue entry ' + id);
      for (const before of incoming.get(id) ?? []) reachable.add(before);
    }
    const paths: string[][] = [];
    const path: string[] = [];
    const junction = (id: string) => segments[id].at(-1)!.join(',');
    const visited = new Set([junction(pushback)]);
    function walk(from: string) {
      for (const to of turns[from] ?? []) {
        if (!reachable.has(to) || visited.has(junction(to))) continue;
        visited.add(junction(to));
        path.push(to);
        if (entries.includes(to)) paths.push([...path]);
        else walk(to);
        path.pop();
        visited.delete(junction(to));
      }
    }
    walk(pushback);
    return paths;
  }

  function label(path: string[], runway: string) {
    if (!taxiways) return;
    const ordered: string[] = [];
    for (const id of path) {
      const names = taxiways[id];
      if (!names) throw new Error('Missing taxiway designations on ' + id);
      for (const name of names) if (ordered.at(-1) !== name) ordered.push(name);
    }
    for (const name of network.queueExtensions?.[runway] ?? [])
      if (ordered.at(-1) !== name) ordered.push(name);
    if (!ordered.length)
      throw new Error('Unnamed taxi route via ' + path.join(', '));
    return ordered.join(' ');
  }
  return { paths, label };
}
