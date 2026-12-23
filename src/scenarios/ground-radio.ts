import type { Airport } from '../airports/types.ts';
import type { TrafficSeed } from '../simulation/types.ts';

export interface GroundRadioPermission {
  defaultRoute?: string;
  routes: string[];
  crossings: string[][];
  inactive: string[];
  pushback?: true;
}

export function groundRadioPermissions({
  airport,
  active,
  seeds,
  fleet,
  groundRoutes,
  arrivalCrossings,
}: {
  airport: Airport;
  active: string[];
  seeds: TrafficSeed[];
  fleet: Record<string, { arrival?: boolean; departureStand?: string }>;
  groundRoutes: ReadonlyMap<string, { label?: string } | undefined>;
  arrivalCrossings: ReadonlyMap<string, string[][]>;
}) {
  const permissions = new Map<string, GroundRadioPermission>();
  const network = airport.ground;
  const activePavements = new Set(
    active.map((runway) => airport.directions[runway].pavement),
  );
  for (const [id, runway] of seeds) {
    const flight = fleet[id];
    const stand = flight.departureStand
      ? network?.stands[flight.departureStand]
      : undefined;
    const staging = network?.staging?.[runway];
    const paths = stand?.departures[runway] ?? (staging ? [staging] : []);
    const crossings = flight.arrival
      ? (arrivalCrossings.get(runway) ?? [])
      : paths.map((path) =>
          path.flatMap((segment) => {
            const target = network?.crossings?.[segment];
            return target ? [target] : [];
          }),
        );
    const routes = stand?.departureLabels?.[runway] ?? [];
    const defaultRoute = groundRoutes.get(id)?.label;
    if (!routes.length && !crossings.some((route) => route.length) && !stand)
      continue;
    permissions.set(id, {
      routes,
      ...(defaultRoute ? { defaultRoute } : {}),
      crossings,
      inactive: [...new Set(crossings.flat())].filter(
        (target) => !activePavements.has(airport.directions[target].pavement),
      ),
      ...(stand && !flight.arrival ? { pushback: true } : {}),
    });
  }
  return permissions;
}
