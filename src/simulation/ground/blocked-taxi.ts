import type { createAirportGeometry } from '../../airports/geometry.ts';
import type { Mission } from '../../scenarios/scenario.ts';
import { groundPilotMessage } from '../../radio/phraseology/ground-radio.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import { aircraftOrder, type AircraftSnapshot } from '../movement/snapshot.ts';
import type { createRunwayExits } from '../runway-operations/exits.ts';
import type { Aircraft, Point, Shift } from '../types.ts';
import { arrivalPaths } from './arrival-paths.ts';
import { pathPrefix } from './merge.ts';
import { rankTaxiRoutes } from './recommendations.ts';
import { onGround, pathNearPoints } from './spacing.ts';
import {
  createTaxiAmendments,
  taxiwayHoldDistance,
} from './taxi-amendments.ts';
import type { createTraffic } from './traffic.ts';

function stoppedTraffic(p: AircraftSnapshot) {
  return (
    onGround(p) &&
    p.motion.groundSpeed < 0.1 &&
    (p.taxiHeld ||
      taxiwayHoldDistance(p) < 0.1 ||
      p.groundRequest === 'taxi' ||
      p.phase === 'holdingCross' ||
      p.phase === 'holding')
  );
}

function sameQueue(p: AircraftSnapshot, traffic: AircraftSnapshot) {
  return (
    !p.arrival &&
    !traffic.arrival &&
    p.rwy === traffic.rwy &&
    p.departureEntry === traffic.departureEntry &&
    (traffic.phase === 'holding' ||
      (traffic.phase === 'taxiIn' &&
        traffic.groundRequest === 'taxi' &&
        pathNearPoints(
          [p.motion.route.at(-1)!],
          [[traffic.motion.x, traffic.motion.z]],
        )))
  );
}

// Give a crew that just called Ground time to get moving. Explicit stops
// still warrant an early request while there is room to change routes.
function waitingForClearance(
  p: Aircraft,
  blocker: AircraftSnapshot,
  now: number,
) {
  if (blocker.groundRequest !== 'taxi') {
    delete p.taxiObstruction;
    return false;
  }
  if (p.taxiObstruction?.traffic !== blocker.id)
    p.taxiObstruction = { traffic: blocker.id, since: now };
  return now - p.taxiObstruction.since < 8;
}

export function createBlockedTaxiReports(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
  exits: ReturnType<typeof createRunwayExits>,
  traffic: ReturnType<typeof createTraffic>,
) {
  const { lane, localToWorld } = geometry;
  const revisions = createTaxiAmendments(
    geometry,
    traffic.groundDepartures,
    arrivalPaths(geometry, exits),
  );

  let lastSnapshot: readonly AircraftSnapshot[] | undefined;
  let stationary: { id: string; point: Point; traffic: AircraftSnapshot }[] =
    [];

  return function reportBlockedTaxi(
    s: Shift,
    p: Aircraft,
    before: AircraftSnapshot,
    planes: readonly AircraftSnapshot[],
  ) {
    if (
      !p.manualGround ||
      before.controller !== 'ground' ||
      before.groundRequest ||
      !before.motion.route.length ||
      !['taxiIn', 'taxi'].includes(before.phase)
    ) {
      delete p.taxiObstruction;
      delete p.blockedTaxi;
      return;
    }
    const start: Point = [before.x, before.z];
    const r = lane(before.rwy);
    const route = before.motion.route.map((point) => localToWorld(r, point));
    const ahead = pathPrefix(start, route, 3 * SURFACE_SPACING);
    if (planes !== lastSnapshot) {
      lastSnapshot = planes;
      stationary = planes.filter(stoppedTraffic).map((traffic) => ({
        traffic,
        id: traffic.id,
        point: [traffic.x, traffic.z],
      }));
    }
    const stopped = stationary.filter(({ id }) => id !== p.id);
    const blocker = stopped
      .filter(
        ({ point, traffic }) =>
          !sameQueue(before, traffic) && pathNearPoints(ahead, [point]),
      )
      .sort(
        (a, b) =>
          Math.hypot(a.point[0] - start[0], a.point[1] - start[1]) -
            Math.hypot(b.point[0] - start[0], b.point[1] - start[1]) ||
          aircraftOrder(a, b),
      )[0];
    if (!blocker) {
      delete p.taxiObstruction;
      delete p.blockedTaxi;
      return;
    }
    if (p.blockedTaxi && p.blockedTaxi.traffic !== blocker.id)
      delete p.blockedTaxi;
    if (waitingForClearance(p, blocker.traffic, s.t)) return;
    if (
      p.blockedTaxi?.traffic === blocker.id ||
      !s.recording.activated ||
      before.taxiHeld ||
      before.taxiwayHold ||
      before.trafficSequence
    )
      return;

    const positions = stopped.map(({ point }) => point);
    const options = revisions
      .options(p)
      .amendments.filter(
        (option) =>
          !pathNearPoints(option.firstLeg, positions) &&
          !exits.taxiBlocked(option.firstLeg, planes, p.id),
      );
    const alternative = rankTaxiRoutes(
      options.map((option) => ({ ...option, ...option.preview })),
      [],
      traffic.activeRunway,
    )[0];
    const event = groundPilotMessage(
      {
        id: p.id,
        radio: 'groundBlockedTaxi',
        rwy: p.rwy,
        destination: alternative?.via,
      },
      mission,
    );
    if (!event) return;
    p.blockedTaxi = {
      traffic: blocker.id,
      reportedAt: s.t,
      ...(alternative
        ? { alternative: alternative.destination, via: alternative.via }
        : {}),
    };
    s.events.push({ ...event, t: s.t });
  };
}
