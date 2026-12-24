import type { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { TrafficSeed } from '../simulation/types.ts';

export interface GroundRadioPermission {
  defaultRoute?: string;
  defaultEntry?: string;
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
  geometry,
  arrivalCrossings,
}: {
  airport: Airport;
  active: string[];
  seeds: TrafficSeed[];
  fleet: Record<
    string,
    { arrival?: boolean; arrivalStand?: string; departureStand?: string }
  >;
  geometry: Pick<
    ReturnType<typeof createAirportGeometry>,
    | 'arrivalExits'
    | 'departureEntries'
    | 'groundArrivalOptions'
    | 'groundDepartureOptions'
  >;
  groundRoutes: ReadonlyMap<string, { label?: string } | undefined>;
  arrivalCrossings: ReadonlyMap<string, string[][]>;
}) {
  const permissions = new Map<string, GroundRadioPermission>();
  const network = airport.ground;
  const {
    arrivalExits,
    departureEntries,
    groundArrivalOptions,
    groundDepartureOptions,
  } = geometry;
  const activePavements = new Set(
    active.map((runway) => airport.directions[runway].pavement),
  );
  for (const [id, runway] of seeds) {
    const flight = fleet[id];
    const stand = flight.departureStand
      ? network?.stands[flight.departureStand]
      : undefined;
    const departurePaths = flight.arrival
      ? []
      : groundDepartureOptions(flight.departureStand, runway);
    const arrivalStand = flight.arrival && flight.arrivalStand;
    const arrivalPaths = arrivalStand
      ? arrivalExits(runway).flatMap(({ name }) =>
          name ? groundArrivalOptions(runway, name, arrivalStand) : [],
        )
      : [];
    const crossings = flight.arrival
      ? (arrivalCrossings.get(runway) ?? [])
      : departurePaths.map((path) => path.crossings.map((c) => c.runway));
    const paths: { label?: string }[] = flight.arrival
      ? arrivalPaths
      : departurePaths;
    const routes = [
      ...new Set(paths.flatMap(({ label }) => (label ? [label] : []))),
    ];
    const defaultRoute = groundRoutes.get(id)?.label;
    const defaultEntry = flight.arrival
      ? undefined
      : departureEntries(runway)[0];
    if (!routes.length && !crossings.some((route) => route.length) && !stand)
      continue;
    permissions.set(id, {
      routes,
      ...(defaultRoute ? { defaultRoute } : {}),
      ...(defaultEntry ? { defaultEntry } : {}),
      crossings,
      inactive: [...new Set(crossings.flat())].filter(
        (target) => !activePavements.has(airport.directions[target].pavement),
      ),
      ...(stand && !flight.arrival ? { pushback: true } : {}),
    });
  }
  return permissions;
}
