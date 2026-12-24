import { taxiwayHoldDistance } from './taxi-amendments.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import type { AircraftSnapshot } from '../movement/snapshot.ts';
import type { Aircraft, Point } from '../types.ts';
import { onGround, pathNearPoints, pathsConflict } from './spacing.ts';

type Geometry = Pick<
  ReturnType<typeof createAirportGeometry>,
  'lane' | 'localToWorld'
>;
type TaxiRoute = {
  taxi: readonly Point[];
  crossings?: readonly (string | { runway: string })[];
  label?: string;
  isDefaultEntry?: boolean;
};
type TaxiTraffic = readonly Point[];

// Costs are equivalent taxi metres. Runway crossings account for the
// clearance and the wait for a gap in traffic.
const TURN_COST = 25;
const CROSSING_COST = 650;
const ACTIVE_CROSSING_COST = 850;
const OCCUPIED_COST = 180;
const APPROACHING_COST = 90;
const TRAFFIC_LOOKAHEAD = 2 * SURFACE_SPACING;

export function taxiCrossingActivity({
  active,
  airport,
}: Pick<Mission, 'active' | 'airport'>) {
  const { directions } = airport;
  const pavements = new Set(
    active.map((runway) => directions[runway].pavement),
  );
  return (runway: string) => pavements.has(directions[runway].pavement);
}

export function taxiTraffic(
  id: string,
  planes: readonly (Aircraft | AircraftSnapshot)[],
  { lane, localToWorld }: Geometry,
): TaxiTraffic[] {
  const traffic: TaxiTraffic[] = [];
  for (const p of planes) {
    if (p.id === id || !onGround(p)) continue;
    let from: Point = [p.x, p.z];
    const path = [from];
    if (p.motion.route.length && !p.taxiHeld && p.groundRequest !== 'taxi') {
      const runway = lane(p.rwy);
      let remaining = Math.min(TRAFFIC_LOOKAHEAD, taxiwayHoldDistance(p));
      for (const local of p.motion.route) {
        const to = localToWorld(runway, local);
        const dx = to[0] - from[0];
        const dz = to[1] - from[1];
        const length = Math.hypot(dx, dz);
        if (length >= remaining) {
          path.push([
            from[0] + (dx * remaining) / length,
            from[1] + (dz * remaining) / length,
          ]);
          break;
        }
        path.push(to);
        remaining -= length;
        from = to;
      }
    }
    traffic.push(path);
  }
  return traffic;
}

function routeCost(
  { taxi, crossings }: TaxiRoute,
  traffic: readonly TaxiTraffic[],
  activeRunway: (runway: string) => boolean,
) {
  let length = 0;
  let turns = 0;
  let heading: number | undefined;
  for (let i = 1; i < taxi.length; i++) {
    const dx = taxi[i][0] - taxi[i - 1][0];
    const dz = taxi[i][1] - taxi[i - 1][1];
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-6) continue;
    length += distance;
    const next = Math.atan2(dz, dx);
    if (heading !== undefined) {
      const angle = Math.abs(next - heading);
      turns += Math.min(angle, 2 * Math.PI - angle) / (Math.PI / 2);
    }
    heading = next;
  }
  const congestion = traffic.reduce((cost, path) => {
    if (pathNearPoints(taxi, path.slice(0, 1))) return cost + OCCUPIED_COST;
    if (path.length > 1 && pathsConflict(taxi, path))
      return cost + APPROACHING_COST;
    return cost;
  }, 0);
  const crossingCost =
    crossings?.reduce((total, crossing) => {
      const runway = typeof crossing === 'string' ? crossing : crossing.runway;
      return (
        total + (activeRunway(runway) ? ACTIVE_CROSSING_COST : CROSSING_COST)
      );
    }, 0) ?? 0;
  return length + turns * TURN_COST + crossingCost + congestion;
}

export function rankTaxiRoutes<T extends TaxiRoute>(
  routes: readonly T[],
  traffic: readonly TaxiTraffic[],
  activeRunway = (_runway: string) => false,
): T[] {
  return routes
    .map((route) => ({ route, cost: routeCost(route, traffic, activeRunway) }))
    .sort((a, b) => {
      const entryOrder =
        Number(a.route.isDefaultEntry === false) -
        Number(b.route.isDefaultEntry === false);
      if (entryOrder) return entryOrder;
      const first = a.route.label ?? '';
      const second = b.route.label ?? '';
      return a.cost - b.cost || (first < second ? -1 : Number(first > second));
    })
    .map(({ route }) => route);
}
