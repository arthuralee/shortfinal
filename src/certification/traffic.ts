import assert from 'node:assert/strict';
import { createAirportGeometry } from '../airports/geometry.ts';
import { performanceFor } from '../aircraft/performance.ts';
import { createTower } from '../simulation/tower.ts';
import { spokenRunway } from '../radio/phraseology/runways.ts';
import { controllerCue, pilotCue } from '../radio/authorization.ts';
import {
  sayCall,
  spokenTaxiway,
} from '../radio/phraseology/radio-performance.ts';
import type { Mission } from '../scenarios/scenario.ts';
import type { Aircraft } from '../simulation/types.ts';

const TICK = 0.05;

function certifyRadio(tower: ReturnType<typeof createTower>, plane: Aircraft) {
  const mission = tower.mission;
  const { id, rwy: runway } = plane;
  assert(runway);
  const registry = new Map([[mission.id, mission]]);
  const flight = mission.fleet[id];
  const callsign = sayCall(flight.callsign ?? id);
  const cue = { id, scenario: mission.id, rwy: runway };
  const controller = {
    ...cue,
    station: 'tower',
    action: flight.arrival ? 'land' : 'takeoff',
  };
  const pilot = {
    ...cue,
    radio: flight.arrival ? 'visual' : 'departureCheckIn',
  };
  const label = `${mission.id} ${id}`;
  const approved = controllerCue(controller, registry);
  assert(approved, label + ': no approved clearance');
  for (const message of [approved, pilotCue(pilot, registry)]) {
    assert(message, `${label}: no approved radio call`);
    assert(
      message.text.includes(callsign),
      `${label}: callsign missing from radio call`,
    );
    assert(
      message.text.includes(spokenRunway(runway)),
      `${label}: runway missing from radio call`,
    );
  }
  const parsed = tower.parse(approved.text, { [id]: plane });
  assert.equal(
    parsed.id,
    id,
    label + ': clearance could not be addressed (' + parsed.error + ')',
  );
  assert.equal(parsed.action, controller.action, label);
  assert.equal(parsed.runway, runway, label);
  const wrong =
    Object.keys(mission.airport.directions).find(
      (candidate) => candidate !== runway,
    ) ?? String(((Number(runway.slice(0, 2)) + 17) % 36) + 1).padStart(2, '0');
  const wrongClearance = approved.text.replace(
    'runway ' + spokenRunway(runway),
    'runway ' + spokenRunway(wrong),
  );
  assert(
    tower.parse(wrongClearance, { [id]: plane }).error,
    `${label}: parser accepted clearance for wrong runway`,
  );
  assert.equal(
    controllerCue({ ...controller, rwy: wrong }, registry),
    null,
    `${label}: approved clearance for wrong runway`,
  );
  if (flight.arrival)
    assert.equal(
      pilotCue({ ...pilot, rwy: wrong }, registry),
      null,
      `${label}: approved wrong arrival check-in`,
    );
  const routes = flight.arrival
    ? (mission.arrivalCrossings.get(runway) ?? [])
    : [
        mission.groundRoutes
          .get(id)
          ?.crossings.map((crossing) => crossing.runway) ?? [],
      ];
  for (const route of routes) {
    for (const target of route) {
      const cross = controllerCue(
        { ...controller, action: 'cross', rwy: target },
        registry,
      );
      const readback = pilotCue(
        { ...pilot, radio: 'cross', rwy: target },
        registry,
      );
      for (const message of [cross, readback])
        assert(
          message?.text.includes(spokenRunway(target)) &&
            message.text.includes(callsign),
          `${label}: missing crossing wording for ${target}`,
        );
    }
  }
  const unauthorized = Object.keys(mission.airport.directions).find(
    (candidate) => !routes.some((route) => route.includes(candidate)),
  );
  if (unauthorized)
    assert.equal(
      controllerCue(
        { ...controller, rwy: unauthorized, action: 'cross' },
        registry,
      ),
      null,
      `${label}: approved unauthorized crossing`,
    );
  if (flight.arrival) {
    for (const [exit, route] of Object.entries(
      mission.airport.directions[runway].routes?.exits ?? {},
    )) {
      const actions = [
        { action: 'exit', exit },
        ...(route.crossings ?? []).map(({ runway }) => ({
          action: 'cross',
          runway,
        })),
      ];
      const clearance = controllerCue(
        { ...cue, station: 'tower', actions },
        registry,
      );
      assert(
        clearance && clearance.text.includes(spokenTaxiway(exit)),
        `${label}: missing taxiway ${exit} in clearance`,
      );
      assert.deepEqual(
        tower.parse(clearance.text, { [id]: plane }).actions,
        actions,
        `${label}: invalid spoken taxiway ${exit}`,
      );
    }
  }
}

function certifyCrossings(
  mission: Mission,
  geometry: ReturnType<typeof createAirportGeometry>,
  plane: Aircraft,
  crossed: string[],
  label: string,
) {
  const { groundRoutes } = mission;
  const assigned = plane.rwy;
  if (groundRoutes.has(plane.id)) {
    const route = plane.taxiRoute
      ? geometry
          .groundDepartureOptions(
            mission.fleet[plane.id].departureStand,
            assigned,
          )
          .find((r) => r.label === plane.taxiRoute)
      : groundRoutes.get(plane.id);
    assert(route, label + ': invalid departure route');
    assert.deepEqual(
      crossed,
      route.crossings.map(({ runway }) => runway),
      `${label}: skipped departure crossing`,
    );
  }
  if (plane.arrival)
    assert(
      mission.arrivalCrossings
        .get(assigned)
        ?.some((route) => route.join() === crossed.join()),
      `${label}: skipped arrival crossing`,
    );
}

function exercise(
  tower: ReturnType<typeof createTower>,
  shift: ReturnType<typeof tower.fresh>,
  plane: Aircraft,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const { airport, id, recordedSchedule } = tower.mission;
  const { motion, rwy: assigned } = plane;
  assert(motion && assigned);
  const label = `${id} ${plane.id} (${plane.type} runway ${plane.rwy})`;

  const position = [plane.x, plane.z, plane.y];
  const crossed: string[] = [];
  const issue = (action: string, runway = assigned) => {
    const result = tower.execute(shift, plane.id, {
      action,
      destination: runway,
    });
    assert(
      result.text,
      `${label}: ${action} ${runway} failed (${result.error})`,
    );
  };
  function crossAtHold(available: string[]) {
    const target = plane.crossingRequest ?? plane.nextCrossingRunway;
    assert(target, `${label}: crossing hold lacks a runway`);
    assert(
      !tower.occupied(shift, target),
      `${label}: entered runway ${target} before clearance`,
    );
    assert(
      !available.includes('takeoff'),
      `${label}: takeoff authorized at crossing hold`,
    );
    if (!available.includes('cross')) return;
    const wrong = Object.keys(airport.directions).find(
      (candidate) => candidate !== target,
    );
    if (wrong)
      assert(
        tower.execute(shift, plane.id, {
          action: 'cross',
          destination: wrong,
        }).error,
        `${label}: accepted crossing of ${wrong} while holding at ${target}`,
      );
    issue('cross', target);
    crossed.push(target);
  }
  // A recorded window can close while a flight is still being worked.
  // Exercise its movement with time left on the clock.
  const limit = recordedSchedule ? shift.t + 900 : tower.mission.duration;
  while (!shift.finished && shift.t < limit) {
    if (plane.phase === 'runwaystop')
      assert.fail(`${label}: did not reach a usable runway exit`);
    if (plane.phase === 'rolling' && !plane.arrival && motion.x <= 0)
      assert(
        plane.y > 0,
        `${label}: departure reached end of pavement before rotation`,
      );

    const available = tower.available(plane);
    if (plane.arrival && available.includes('land')) issue('land');
    if (available.includes('handoffGround')) issue('handoffGround');
    if (plane.phase === 'holdingCross') crossAtHold(available);
    if (available.includes('takeoff')) issue('takeoff');
    if (available.includes('handoff') && !plane.arrival) issue('handoff');
    if (['parked', 'departed'].includes(plane.phase)) break;
    tower.step(shift, TICK);
    assert(
      [plane.x, plane.z, plane.y, plane.spd].every(Number.isFinite),
      `${label}: nonfinite aircraft motion`,
    );
  }
  assert.equal(
    plane.phase,
    plane.arrival ? 'parked' : 'departed',
    `${label}: unable to complete movement`,
  );
  if (plane.arrivalStand) {
    const network = airport.ground!;
    const [x, z] =
      network.segments[network.stands[plane.arrivalStand].pushback][0];
    assert.equal(plane.controller, 'ramp', label);
    assert(
      Math.hypot(plane.x - x, plane.z - z) <= 0.1,
      label + ' missed assigned stand',
    );
  }
  assert.equal(shift.moved, 1, `${label}: completion not recorded`);
  assert.notDeepEqual(
    [plane.x, plane.z, plane.y],
    position,
    `${label}: aircraft did not move`,
  );
  assert.equal(shift.conflicts, 0, label);
  certifyCrossings(tower.mission, geometry, plane, crossed, label);
}

export function certifyTraffic(mission: Mission) {
  const exercised = new Set<string>();
  const geometry = createAirportGeometry(mission.airport);
  for (const seed of mission.seeds) {
    const [id, runway, due] = seed;
    const flight = mission.fleet[id];
    const route = mission.groundRoutes.get(id);
    const tower = createTower({
      ...mission,
      seeds: [seed],
      fleet: { [id]: flight },
      groundRoutes: new Map(route ? [[id, route]] : []),
    });
    const shift = tower.fresh();
    assert.equal(
      shift.schedule?.[0]?.id,
      id,
      `${mission.id}: missing strip for ${id}`,
    );
    if (due > 0) {
      assert(!shift.planes[id], `${mission.id}: early spawn for ${id}`);
      shift.t = due;
      tower.step(shift, Number.EPSILON);
    }
    const plane = shift.planes[id];
    assert(
      plane && plane.type === flight.type && plane.rwy === runway,
      `${mission.id}: incorrect spawn for ${id}`,
    );
    assert.equal(
      plane.motion?.perf,
      performanceFor(plane.type),
      `${mission.id}: wrong performance for ${id}`,
    );
    certifyRadio(tower, plane);
    const r = geometry.lane(runway);
    assert(r, `${mission.id}: unknown runway ${runway}`);
    const expected = plane.arrival
      ? geometry.localToWorld(r, [r.threshold + mission.checkIn, 0])
      : (route?.pushback[0] ?? route?.taxi[0]);
    if (expected)
      assert(
        Math.hypot(plane.x - expected[0], plane.z - expected[1]) < 0.1,
        `${mission.id}: incorrect spawn position for ${id}`,
      );
    assert(
      [plane.x, plane.y, plane.z].every(Number.isFinite),
      `${mission.id}: nonfinite spawn for ${id}`,
    );
    if (!plane.arrival)
      assert(
        !tower.occupied(shift, runway),
        `${mission.id}: ${id} spawned on runway ${runway}`,
      );
    const key = JSON.stringify([
      flight.type,
      !!flight.arrival,
      runway,
      flight.departureStand,
      flight.arrivalStand,
    ]);
    if (exercised.has(key)) continue;
    exercised.add(key);
    // Exercise an isolated operation from a fresh clock so its available taxi
    // time is independent of where the recorded movement landed in the day.
    shift.t = 0;
    plane.due = 0;
    if (plane.pushbackAt !== undefined) plane.pushbackAt -= due;
    tower.activate(shift);
    exercise(tower, shift, plane, geometry);
  }
}
