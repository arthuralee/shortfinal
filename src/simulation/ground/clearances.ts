import type { arrivalPaths } from './arrival-paths.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandResult,
  Shift,
} from '../types.ts';
import { crossingTarget } from '../commands/surface-plans.ts';
import { aircraftSnapshot } from '../movement/snapshot.ts';
import { applyGroundDispatch } from './dispatch.ts';
import type { createTraffic } from './traffic.ts';
import type { createGroundSpacing } from './spacing.ts';

type GroundIntent = Extract<CommandIntent, { action: string }>;

export function createGroundClearances(
  traffic: ReturnType<typeof createTraffic>,
  exits: Pick<
    ReturnType<typeof createRunwayExits>,
    'taxiBlocked' | 'crossingBlocked'
  >,
  clearOfApronTraffic: ReturnType<
    typeof createGroundSpacing
  >['clearOfApronTraffic'],
  inbound: ReturnType<typeof arrivalPaths>,
  startCrossing: (p: Aircraft) => void,
) {
  const { groundDepartures, activeRunway, continueGroundTaxi } = traffic;

  function taxiOptions(p: Aircraft): GroundIntent[] {
    if (p.arrival)
      return [
        { action: 'taxi' },
        ...inbound
          .labels(p)
          .map((destination) => ({ action: 'taxi', destination })),
      ];
    const routes = groundDepartures.labels(p.id);
    return routes.length
      ? routes.map((destination) => ({ action: 'taxi', destination }))
      : [{ action: 'taxi' }];
  }

  function options(p: Aircraft): GroundIntent[] {
    if (!p.manualGround) return [];
    if (p.controller === 'ramp' && p.phase === 'gate')
      return [{ action: p.pushbackHeld ? 'releasePushback' : 'holdPushback' }];
    if (p.controller !== 'ground') return [];
    if (p.groundRequest === 'taxi') {
      const routes = taxiOptions(p);
      if (p.pendingTaxi)
        routes.unshift({ action: p.taxiHeld ? 'resumeTaxi' : 'holdTaxi' });
      return routes;
    }
    if (p.groundRequest === 'tower') return [{ action: 'contactTower' }];
    const runway = crossingTarget(p);
    if (p.groundRequest === 'crossing' && runway)
      return [
        activeRunway(runway)
          ? { action: 'contactTower' }
          : { action: 'crossInactive', runway },
      ];
    if ((p.phase === 'taxiIn' || p.phase === 'taxi') && p.motion.route.length)
      return [{ action: p.taxiHeld ? 'resumeTaxi' : 'holdTaxi' }];
    return [];
  }

  function apply(s: Shift, p: Aircraft, intent: GroundIntent): CommandResult {
    const { action, runway, destination } = intent;
    if (action === 'holdPushback' || action === 'releasePushback')
      return applyGroundDispatch(p, { action, runway, destination });
    const available = options(p).filter((option) => option.action === action);
    if (!available.length)
      return {
        error: 'Ground instruction unavailable from our current position.',
      };
    if (action === 'taxi') return clearTaxi(s, p, intent, available);
    if (destination !== undefined)
      return { error: 'This Ground instruction does not take a taxi route.' };
    if (action === 'holdTaxi' || action === 'resumeTaxi') {
      if (runway !== undefined)
        return { error: 'This Ground instruction does not take a runway.' };
      if (action === 'resumeTaxi' && p.pendingTaxi)
        return clearTaxi(
          s,
          p,
          { action: 'taxi', ...p.pendingTaxi },
          taxiOptions(p),
        );
      if (action === 'holdTaxi') p.taxiHeld = true;
      else delete p.taxiHeld;
      return {
        text: action === 'holdTaxi' ? 'Holding position.' : 'Resuming taxi.',
      };
    }
    return clearRunwayHold(s, p, intent);
  }

  function clearTaxi(
    s: Shift,
    p: Aircraft,
    { runway, destination }: GroundIntent,
    available: GroundIntent[],
  ): CommandResult {
    if (runway !== undefined && runway !== p.rwy)
      return { error: 'Aircraft is assigned runway ' + p.rwy + '.' };
    if (!p.arrival && destination === undefined && available.length > 1)
      return {
        error: 'Say again the taxi route. More than one route is available.',
      };
    if (
      destination !== undefined &&
      !available.some((option) => option.destination === destination)
    )
      return {
        error: 'Unable, that taxi route is unavailable from our position.',
      };
    const path = p.arrival
      ? undefined
      : groundDepartures.get(p.id, destination);
    if (
      path &&
      exits.taxiBlocked(
        path.firstTaxiPath,
        Object.values(s.planes).map(aircraftSnapshot),
      )
    )
      return {
        error:
          'Unable, opposing taxi traffic. Hold position or choose another route.',
      };
    if (p.arrival) {
      const error = inbound.start(
        p,
        Object.values(s.planes).map(aircraftSnapshot),
        destination,
      );
      if (error) return { error };
      p.phase = 'taxi';
    } else {
      if (destination !== undefined) p.taxiRoute = destination;
      if (path) p.departureEntry = path.entry;
      continueGroundTaxi(p, 0);
    }
    delete p.groundRequest;
    delete p.pendingTaxi;
    delete p.taxiHeld;
    return { text: 'Taxi clearance applied.' };
  }

  function clearRunwayHold(
    s: Shift,
    p: Aircraft,
    { action, runway }: GroundIntent,
  ): CommandResult {
    const target =
      p.groundRequest === 'crossing' ? crossingTarget(p) : undefined;
    if (runway !== undefined && runway !== (target ?? p.rwy))
      return {
        error: 'Unable, our next hold is runway ' + (target ?? p.rwy) + '.',
      };
    if (target && p.arrival) {
      const snapshot = Object.values(s.planes).map(aircraftSnapshot);
      if (
        !clearOfApronTraffic(p, snapshot) ||
        exits.crossingBlocked(p, snapshot)
      )
        return { error: 'Unable, traffic is blocking the crossing exit.' };
    }
    delete p.groundRequest;
    if (action === 'crossInactive') {
      startCrossing(p);
      return { text: 'Crossing clearance applied.' };
    }
    p.controller = 'tower';
    delete p.groundHandoff;
    if (target) p.holdShortRunway = p.crossingRequest = target;
    return { text: 'Tower has the aircraft.' };
  }

  return { options, apply };
}
