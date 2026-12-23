import type { CommandIntent } from '../simulation/types.ts';

// Routes arrive in distance order. Keep the shortest, a simple low-crossing
// option, and a different approach to the queue. Voice retains every route.
export function suggestedCommands(
  options: CommandIntent[],
  preview: (route: string) => number,
) {
  if (options.length <= 3) return options;
  const routes = options.flatMap((intent) => {
    if (
      !('action' in intent) ||
      intent.action !== 'taxi' ||
      !intent.destination
    )
      return [];
    const names = intent.destination.split(' ');
    return [{ intent, names, crossings: preview(intent.destination) }];
  });
  if (routes.length !== options.length) return options;
  const [shortest] = routes;
  const simple = routes
    .filter((r) => new Set(r.names).size === r.names.length)
    .sort((a, b) => a.names.length - b.names.length);
  const least =
    simple.toSorted((a, b) => a.crossings - b.crossings)[0] ?? shortest;
  const picks = new Set([shortest, least]);
  for (const route of simple) {
    if ([...picks].every((p) => p.names.at(-1) !== route.names.at(-1)))
      picks.add(route);
  }
  return [...new Set([...picks, ...simple])].slice(0, 3).map((r) => r.intent);
}
