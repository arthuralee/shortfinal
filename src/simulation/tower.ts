import { createTowerCoordination } from './ground/tower-coordination.ts';
import { reportWaiting } from './ground/waiting.ts';
import { createBlockedTaxiReports } from './ground/blocked-taxi.ts';
import { createRouteRequest } from './ground/route-request.ts';
import { cancelPending } from './commands/amendments.ts';
import { taxiTraffic } from './ground/recommendations.ts';
import { createRunwayTraffic } from './runway-operations/runway-traffic.ts';
import { createSimulatedTower } from './runway-operations/simulated-tower.ts';
import { createPilotReports } from './pilot-reports.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Mission } from '../scenarios/scenario.ts';
import type { Aircraft, Shift, TaxiPreview } from './types.ts';
import { recordStep } from './replay/recording.ts';
import { createTraffic } from './ground/traffic.ts';
import { createGroundSpacing } from './ground/spacing.ts';
import { createRunwayExits } from './runway-operations/exits.ts';
import { createRunwayOccupancy } from './runway-operations/occupancy.ts';
import { createConflictDetection } from './conflicts/detection.ts';
import { createClearances } from './commands/clearances.ts';
import { createTowerTransmissions } from './commands/transmissions.ts';
import { createTowerEvents } from './tower-events.ts';
import { createAircraftStep } from './movement/step-aircraft.ts';
import {
  aircraftOrder,
  aircraftSnapshot,
  hasLivePosition,
} from './movement/snapshot.ts';

export function createTower(mission: Mission) {
  const { airport } = mission;
  const geometry = createAirportGeometry(airport);
  const traffic = createTraffic(mission, geometry);
  const { fresh, admitTraffic, groundDepartures } = traffic;
  const exits = createRunwayExits(geometry, Object.keys(airport.directions));
  const { allocateExits } = exits;
  const { occupied, reservation, physicallyOccupies } =
    createRunwayOccupancy(geometry);
  const events = createTowerEvents(
    mission,
    createRouteRequest(geometry, exits, traffic),
  );
  const { activate, info, radioCue } = events;
  const reports = createPilotReports(geometry, physicallyOccupies, radioCue);
  const { checkRunwayConflicts, checkSeparation } = createConflictDetection(
    mission,
    geometry,
    exits,
    groundDepartures,
    physicallyOccupies,
    info,
  );
  const spacing = createGroundSpacing(
    geometry,
    groundDepartures,
    exits.usedExit,
  );
  const clearances = createClearances(
    geometry,
    exits,
    traffic,
    events,
    spacing,
  );
  let runwayTraffic: ReturnType<typeof createRunwayTraffic> | undefined;
  let simulatedTower: ReturnType<typeof createSimulatedTower> | undefined;
  const { issue, resumeSurfacePlan } = clearances;
  const transmissions = createTowerTransmissions(
    mission,
    geometry.lane,
    exits,
    reservation,
    issue,
    events,
  );
  const { trafficAhead, surfaceMergeLimits } = spacing;
  const reportBlockedTaxi = createBlockedTaxiReports(
    mission,
    geometry,
    exits,
    traffic,
  );
  const coordinateTower = createTowerCoordination(traffic);
  const stepPlane = createAircraftStep(
    geometry,
    traffic,
    exits,
    spacing,
    events,
    resumeSurfacePlan,
  );

  function shiftComplete(s: Shift, planes: Aircraft[]) {
    if (s.continuous) return false;
    const deadline = s.t >= s.shiftDuration - 1e-8;
    if (!deadline && mission.fullDuration && s.t < mission.duration - 1e-8)
      return false;
    const pending = planes.filter(
      (p) => p.phase !== 'parked' && p.phase !== 'departed',
    );
    if (!s.queue.length && !pending.length) return true;
    if (!deadline) return false;
    // Extra time can finish an accepted handoff, never a missing clearance.
    if (
      mission.parkingGrace &&
      s.shiftDuration === mission.duration &&
      !s.queue.length &&
      pending.every((p) => p.phase === 'taxi' && p.arrivalTaxi)
    ) {
      s.shiftDuration += mission.parkingGrace;
      return false;
    }
    return true;
  }

  function step(s: Shift, dt: number) {
    if (s.finished) return;
    if (s.pendingReadbacks) clearances.releaseReadbacks(s);
    recordStep(s.recording, dt);
    if (s.continuous) {
      const delta = dt - s.continuous.correction;
      const next = s.t + delta;
      s.continuous.correction = next - s.t - delta;
      s.t = next;
    } else s.t = Math.min(s.shiftDuration, s.t + dt);
    s.activeConflict = false;
    for (const p of admitTraffic(s).sort(aircraftOrder)) {
      if (p.returning) cancelPending(s, p.id);
      if (p.groundRequest) events.groundCheckIn(s, p);
      else radioCue(s, p, p.arrival ? 'visual' : 'departureCheckIn');
    }
    const ps = Object.values(s.planes)
      .filter(hasLivePosition)
      .sort(aircraftOrder);
    if (s.controlMode === 'ground' && Math.floor(s.t) > Math.floor(s.t - dt)) {
      simulatedTower ??= createSimulatedTower(
        mission,
        geometry,
        traffic.activeRunway,
        reservation,
        spacing.clearOfApronTraffic,
        clearances.executeAutomatic,
      );
      simulatedTower(s, ps);
    }
    // Motion updates preserve aircraft identity. Every observation of another
    // aircraft during movement uses its position and route at tick start.
    const snapshot = ps.map(aircraftSnapshot);
    const mergeLimits = surfaceMergeLimits(snapshot);
    const exitDecisions = allocateExits(snapshot);
    const tick: Shift = { ...s, events: [] };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      reportBlockedTaxi(tick, p, snapshot[i], snapshot);
      coordinateTower(tick, p);
      stepPlane(
        tick,
        p,
        Math.min(dt, s.t - p.due),
        trafficAhead(snapshot, snapshot[i]),
        snapshot,
        mergeLimits.get(p.id),
        exitDecisions.get(p.id),
      );
      if (
        p.groundRequest &&
        (p.groundRequest !== snapshot[i].groundRequest ||
          p.taxiReadyAt !== snapshot[i].taxiReadyAt)
      )
        events.groundCheckIn(tick, p, snapshot);
      reportWaiting(tick, p, mission);
      reports.observe(tick, p, snapshot[i], snapshot);
    }
    if (tick.lastPilotCallAt !== undefined)
      s.lastPilotCallAt = tick.lastPilotCallAt;
    s.queue = tick.queue;
    s.score = tick.score;
    s.moved = tick.moved;
    for (const e of tick.events) s.events.push(e);
    checkRunwayConflicts(s, ps);
    checkSeparation(s, ps);
    if (s.finished) return;
    if (shiftComplete(s, ps)) {
      s.finished = true;
      info(s, 'Shift complete.');
    }
  }

  const { clearance, command, execute, available, actionOptions } = clearances;

  return {
    mission,
    fresh,
    radioCue,
    currentReport: (s: Shift, event: Shift['events'][number]) => {
      if (!reports.current(s, event)) return false;
      if (
        event.radio !== 'groundBlockedTaxi' ||
        !event.destination ||
        !event.id
      )
        return true;
      const p = s.planes[event.id];
      const route = p.blockedTaxi?.alternative;
      return !!route && !!clearances.previewAmendment(p, route);
    },
    activate,
    ...transmissions,
    clearance,
    command,
    execute,
    issue,
    step,
    occupied,
    activeRunway: traffic.activeRunway,
    get runwayTraffic() {
      return (runwayTraffic ??= createRunwayTraffic(
        mission,
        geometry,
        reservation,
      ));
    },
    taxiPaths: geometry.taxiPaths,
    taxiTraffic: (id: string, planes: readonly Aircraft[]) =>
      taxiTraffic(id, planes, geometry),
    previewTaxi: (
      id: string,
      route?: string,
      p?: Aircraft,
      hold = false,
    ): TaxiPreview | undefined =>
      p?.id === id && route && !p.groundRequest && p.controller === 'ground'
        ? clearances.previewAmendment(p, route, hold)
        : p?.arrival && p.id === id
          ? clearances.previewArrival(p, route)
          : groundDepartures.preview(id, route),
    available,
    actionOptions,
  };
}
