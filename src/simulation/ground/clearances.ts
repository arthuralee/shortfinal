import { creditMovement } from '../evaluation.ts';
import type { createAirportGeometry } from '../../airports/geometry.ts';
import { createTaxiAmendments } from './taxi-amendments.ts';
import type { arrivalPaths } from './arrival-paths.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type {
  Aircraft,
  CommandIntent,
  CommandOption,
  CommandResult,
  Shift,
} from '../types.ts';
import { explicitHold } from '../pilot-reports.ts';
import { crossingTarget } from '../commands/surface-plans.ts';
import { aircraftSnapshot } from '../movement/snapshot.ts';
import { applyPace } from '../commands/pace.ts';
import { applyGroundDispatch } from './dispatch.ts';
import { applyConditionalTaxi } from './conditional-taxi.ts';
import type { createTraffic } from './traffic.ts';
import type { createGroundSpacing } from './spacing.ts';

type GroundIntent = Extract<CommandIntent, { action: string }>;

const towerTransfers = (): GroundIntent[] => [
  { action: 'contactTower' },
  { action: 'monitorTower' },
];

export function createGroundClearances(
  traffic: ReturnType<typeof createTraffic>,
  exits: Pick<
    ReturnType<typeof createRunwayExits>,
    'taxiBlocked' | 'crossingBlocked'
  >,
  spacing: ReturnType<typeof createGroundSpacing>,
  inbound: ReturnType<typeof arrivalPaths>,
  startCrossing: (p: Aircraft) => void,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const { groundDepartures, activeRunway, continueGroundTaxi } = traffic;

  const revisions = createTaxiAmendments(geometry, groundDepartures, inbound);
  const { clearOfApronTraffic, trafficSequenceTargets, applyTrafficSequence } =
    spacing;

  function previewAmendment(p: Aircraft, destination: string, hold = false) {
    const { amendments, holds } = revisions.options(p);
    return hold
      ? holds.find((h) => h.taxiway === destination)?.preview
      : amendments.find((a) => a.destination === destination)?.preview;
  }

  function spokenIntent(p: Aircraft, intent: GroundIntent) {
    if (intent.action !== 'reviseTaxi') return intent;
    const option = revisions
      .options(p)
      .amendments.find((a) => a.destination === intent.destination);
    return option ? { action: intent.action, destination: option.via } : intent;
  }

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

  function movingOptions(p: Aircraft, s?: Shift) {
    const options: (GroundIntent & CommandOption)[] = [];
    if (p.trafficSequence?.waitForPass) return [{ action: 'holdTaxi' }];
    if (!p.taxiHeld) options.push({ action: 'holdTaxi' });
    if (p.taxiHeld || p.taxiwayHold || p.trafficSequence)
      options.push({ action: 'resumeTaxi' });
    const { amendments, holds } = revisions.options(p);
    for (const { taxiway } of holds)
      if (taxiway !== p.taxiwayHold?.taxiway)
        options.push({ action: 'holdShortTaxiway', destination: taxiway });
    for (const { taxiway } of revisions.monitorPoints(p))
      options.push({ action: 'monitorTower', destination: taxiway });
    if (s) {
      const planes = Object.values(s.planes).map(aircraftSnapshot);
      for (const action of ['giveWay', 'follow'] as const)
        for (const { id } of trafficSequenceTargets(planes, p, action))
          options.push({ action, destination: id });
    }
    for (const { destination, via, turn } of amendments)
      options.push({
        action: 'reviseTaxi',
        destination,
        via,
        ...(turn ? { turn } : {}),
      });
    return options;
  }

  function options(p: Aircraft, s?: Shift): (GroundIntent & CommandOption)[] {
    if (!p.manualGround || p.taxiReadyAt !== undefined) return [];
    if (p.controller === 'ramp' && p.phase === 'gate')
      return [{ action: p.pushbackHeld ? 'releasePushback' : 'holdPushback' }];
    if (p.controller !== 'ground') return [];
    if (p.groundRequest === 'taxi') {
      const routes = taxiOptions(p);
      if (p.pendingTaxi)
        routes.unshift({ action: p.taxiHeld ? 'resumeTaxi' : 'holdTaxi' });
      return routes;
    }
    if (p.groundRequest === 'tower') return towerTransfers();
    const runway = crossingTarget(p);
    if (p.groundRequest === 'crossing' && runway)
      return activeRunway(runway)
        ? towerTransfers()
        : [{ action: 'crossInactive', runway }];
    if ((p.phase === 'taxiIn' || p.phase === 'taxi') && p.motion.route.length) {
      return movingOptions(p, s);
    }
    return [];
  }

  function amendTaxi(
    s: Shift,
    p: Aircraft,
    { action, destination, runway }: GroundIntent,
    available: GroundIntent[],
  ) {
    if (
      runway !== undefined ||
      !destination ||
      !available.some((o) => o.destination === destination)
    )
      return {
        error: 'Unable, that instruction is unavailable from our position.',
      };
    if (action === 'holdShortTaxiway') return revisions.hold(p, destination);
    const planes = Object.values(s.planes).map(aircraftSnapshot);
    if (action === 'giveWay' || action === 'follow')
      return applyTrafficSequence(p, planes, action, destination);
    const route = revisions
      .options(p)
      .amendments.find((a) => a.destination === destination);
    if (!route || exits.taxiBlocked(route.firstLeg, planes, p.id))
      return {
        error:
          'Unable, opposing taxi traffic. Hold position or choose another route.',
      };
    const result = revisions.apply(p, destination);
    if (!result.error) {
      delete p.trafficSequence;
      delete p.blockedTaxi;
    }
    return result;
  }

  function applyGroundPace(s: Shift, p: Aircraft, intent: GroundIntent) {
    const { action, destination, runway } = intent;
    const crossing = action === 'groundExpediteCrossing';
    if (
      !p.manualGround ||
      p.controller !== 'ground' ||
      destination !== undefined ||
      (!crossing && runway !== undefined)
    )
      return { error: 'Unable to comply with that Ground instruction now.' };
    return applyPace(
      s,
      p,
      crossing ? 'expediteCrossing' : 'keepSpeedUp',
      runway,
    );
  }

  function apply(s: Shift, p: Aircraft, intent: GroundIntent): CommandResult {
    const result = applyInstruction(s, p, intent);
    if (
      !result.error &&
      (intent.action === 'reviseTaxi' ||
        p.taxiHeld ||
        p.taxiwayHold ||
        p.trafficSequence)
    )
      delete p.monitorAt;
    return result;
  }

  function applyInstruction(
    s: Shift,
    p: Aircraft,
    intent: GroundIntent,
  ): CommandResult {
    const { action, runway, destination } = intent;
    if (p.taxiReadyAt !== undefined)
      return {
        error: 'Crew waiting for final weights. Wait for the taxi request.',
      };
    if (action === 'taxiAfter')
      return applyConditionalTaxi(
        s,
        p,
        intent,
        p.taxiRoute ?? groundDepartures.resolve(p.id)?.label,
        (aircraft, next) => apply(s, aircraft, next),
        spacing,
        revisions.hold,
      );
    if (intent.trafficId !== undefined || intent.yieldAt !== undefined)
      return { error: 'Say again the traffic condition and taxi route.' };
    if (action === 'groundKeepSpeedUp' || action === 'groundExpediteCrossing')
      return applyGroundPace(s, p, intent);
    if (action === 'holdPushback' || action === 'releasePushback')
      return applyGroundDispatch(p, { action, runway, destination });
    if (action === 'monitorTower' && !p.groundRequest)
      return scheduleMonitor(p, intent);
    const available = options(p, s).filter(
      (option) => option.action === action,
    );
    if (!available.length)
      return {
        error: 'Ground instruction unavailable from our current position.',
      };
    if (action === 'taxi') return clearTaxi(s, p, intent, available);
    if (
      action === 'reviseTaxi' ||
      action === 'holdShortTaxiway' ||
      action === 'giveWay' ||
      action === 'follow'
    ) {
      return amendTaxi(s, p, intent, available);
    }
    if (destination !== undefined)
      return { error: 'This Ground instruction does not take a taxi route.' };
    if (action === 'holdTaxi' || action === 'resumeTaxi')
      return taxiHold(s, p, intent);
    return clearRunwayHold(s, p, intent);
  }

  function scheduleMonitor(p: Aircraft, { destination, runway }: GroundIntent) {
    const point = revisions
      .monitorPoints(p)
      .find(({ taxiway }) => taxiway === destination);
    if (!p.manualGround || runway !== undefined || !point)
      return { error: 'Unable, say again the Tower transfer point.' };
    p.monitorAt = point;
    return { text: 'Monitoring Tower passing taxiway ' + destination + '.' };
  }

  function taxiHold(s: Shift, p: Aircraft, { action, runway }: GroundIntent) {
    if (runway !== undefined)
      return { error: 'This Ground instruction does not take a runway.' };
    if (action === 'resumeTaxi' && p.pendingTaxi)
      return clearTaxi(
        s,
        p,
        { action: 'taxi', ...p.pendingTaxi },
        taxiOptions(p),
      );
    if (action === 'holdTaxi') {
      if (p.trafficSequence?.waitForPass) delete p.trafficSequence;
      p.taxiHeld = true;
      delete p.keepTaxiSpeed;
    } else {
      // Resuming from an explicit hold preserves any sequencing order.
      if (!p.taxiHeld && !p.taxiwayHold) delete p.trafficSequence;
      delete p.taxiHeld;
      delete p.taxiwayHold;
    }
    return {
      text: action === 'holdTaxi' ? 'Holding position.' : 'Resuming taxi.',
    };
  }

  function clearTaxi(
    s: Shift,
    p: Aircraft,
    { runway, destination, holdRunway }: GroundIntent,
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
      holdRunway !== undefined &&
      (!destination || path?.legs[1]?.runway !== holdRunway)
    )
      return {
        error:
          'Unable. Say again the taxi route and first runway to hold short of.',
      };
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
    { action, runway, pace }: GroundIntent,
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
      if (pace === 'expedite') p.expediteCrossing = true;
      return { text: 'Crossing clearance applied.' };
    }
    p.controller = 'tower';
    delete p.groundHandoff;
    if (!target && !p.arrival && s.controlMode === 'ground')
      creditMovement(s, 'departures');
    if (target) p.holdShortRunway = p.crossingRequest = target;
    if (action === 'monitorTower') explicitHold(p, target ?? p.rwy);
    return { text: 'Tower has the aircraft.' };
  }

  return { options, apply, previewAmendment, spokenIntent };
}
