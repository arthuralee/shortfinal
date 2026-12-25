import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type { createTraffic } from './traffic.ts';
import type { Aircraft, Shift } from '../types.ts';
import {
  aircraftSnapshot,
  type AircraftSnapshot,
} from '../movement/snapshot.ts';
import { crewRequests } from '../crew.ts';
import { rankTaxiRoutes, taxiTraffic } from './recommendations.ts';
import { arrivalPaths } from './arrival-paths.ts';

export function createRouteRequest(
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: ReturnType<typeof createRunwayExits>,
  { groundDepartures, activeRunway }: ReturnType<typeof createTraffic>,
) {
  const inbound = arrivalPaths(geometry, exits);
  return (s: Shift, p: Aircraft, snapshot?: readonly AircraftSnapshot[]) => {
    if (
      p.groundRequest !== 'taxi' ||
      !crewRequests(s, p, 'preferred-route', 0.2)
    )
      return;
    const options = p.arrival
      ? inbound.routes(p)
      : groundDepartures.routes(p.id);
    if (options.length < 2) return;
    const planes = snapshot ?? Object.values(s.planes).map(aircraftSnapshot);
    const ranked = rankTaxiRoutes<(typeof options)[number]>(
      options,
      taxiTraffic(p.id, planes, geometry),
      activeRunway,
    );
    // The request is only a preference. Ground validates traffic again when
    // issuing a route, including if the controller chooses a different one.
    const route = ranked.find(
      (path) => !exits.taxiBlocked(path.taxi, planes, p.id),
    );
    if (route?.label && route.label.split(' ').length <= 4) return route.label;
  };
}
