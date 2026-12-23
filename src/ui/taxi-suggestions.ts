import {
  rankTaxiRoutes,
  taxiCrossingActivity,
} from '../simulation/ground/recommendations.ts';
import type { ShiftHost } from '../session/shift-host.ts';
import type { CommandIntent, Point } from '../simulation/types.ts';

type TaxiPreview = { taxi: readonly Point[]; crossings: readonly string[] };
type TaxiIntent = Extract<CommandIntent, { action: string }>;
export type TaxiSuggestionHost = Pick<
  ShiftHost,
  'mission' | 'previewTaxi' | 'taxiTraffic'
>;

function samePath(a: TaxiPreview, b: TaxiPreview) {
  return (
    a.taxi.length === b.taxi.length &&
    a.taxi.every(([x, z], i) => x === b.taxi[i][0] && z === b.taxi[i][1])
  );
}

function suggestedCommands(
  options: CommandIntent[],
  preview: (route?: string) => TaxiPreview | undefined,
  traffic: () => Parameters<typeof rankTaxiRoutes>[1],
  activeRunway: (runway: string) => boolean,
) {
  if (
    options.length < 2 ||
    !options.every(
      (intent): intent is TaxiIntent =>
        'action' in intent && intent.action === 'taxi',
    )
  )
    return options;

  const routes = options.flatMap((intent) => {
    const label = intent.destination;
    const path = preview(label);
    return path
      ? [{ ...path, intent, label, names: label?.split(' ') ?? [] }]
      : [];
  });
  if (routes.length !== options.length) return options;

  const defaultRoute = routes.find(({ label }) => label === undefined);
  if (defaultRoute) {
    const alternatives = routes.filter(
      (route) => !samePath(route, defaultRoute),
    );
    return [
      defaultRoute.intent,
      ...rankTaxiRoutes(
        alternatives,
        alternatives.length > 1 ? traffic() : [],
        activeRunway,
      )
        .slice(0, 2)
        .map(({ intent }) => intent),
    ];
  }
  const shortest = routes[0];
  const ranked = rankTaxiRoutes(routes, traffic(), activeRunway);
  if (routes.length <= 3) return ranked.map(({ intent }) => intent);
  const simple = ranked.filter(
    ({ names }) => new Set(names).size === names.length,
  );
  const fewestCrossings = simple.toSorted(
    (a, b) =>
      a.crossings.length - b.crossings.length ||
      a.names.length - b.names.length,
  )[0];
  const picks = new Set([shortest, fewestCrossings ?? ranked[0]]);
  for (const route of ranked) {
    if (picks.size === 3) break;
    if ([...picks].every((pick) => pick.names.at(-1) !== route.names.at(-1)))
      picks.add(route);
  }
  return [...new Set([...picks, ...ranked])]
    .slice(0, 3)
    .map(({ intent }) => intent);
}

export function taxiSuggestions(
  options: CommandIntent[],
  id: string | undefined,
  host: TaxiSuggestionHost,
) {
  const previews = new Map<
    string | undefined,
    ReturnType<ShiftHost['previewTaxi']>
  >();
  function preview(route?: string) {
    if (id !== undefined && !previews.has(route))
      previews.set(route, host.previewTaxi(id, route));
    return previews.get(route);
  }
  return {
    intents: suggestedCommands(
      options,
      preview,
      () => (id === undefined ? [] : host.taxiTraffic(id)),
      taxiCrossingActivity(host.mission),
    ),
    preview,
  };
}
