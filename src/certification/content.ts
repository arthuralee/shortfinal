import assert from 'node:assert/strict';
import aircraftDefinitions from '#content/aircraft';
import { airports } from '../airports/catalog.ts';
import { createAirportGeometry } from '../airports/geometry.ts';
import type { Airport } from '../airports/types.ts';
import type { Point } from '../simulation/types.ts';
import { equipment, resolveAppearance } from '../aircraft/catalog.ts';
import { performanceFor } from '../aircraft/performance.ts';
import { missions } from '../scenarios/missions.ts';
import {
  buildScheduleWindow,
  defineScenario,
  isScheduleWindow,
  MINUTES_PER_DAY,
  type Mission,
} from '../scenarios/scenario.ts';
import { scheduleWindowTraffic } from '../scenarios/window.ts';
import { certifyTraffic } from './traffic.ts';

export function certifyAircraftType(type: string) {
  const performance = performanceFor(type, -1);
  for (const field of [
    'approach',
    'rotation',
    'takeoffAccel',
    'brake',
    'taxi',
    'climb',
    'exitSpeed',
    'length',
    'wingspan',
  ] as const)
    assert(
      Number.isFinite(performance[field]) && performance[field] > 0,
      `${type}: missing or invalid aircraft performance (${field})`,
    );
  assert(
    performance.rotation >= performance.approach,
    `${type}: rotation below approach speed`,
  );
  assert(Object.isFrozen(performance), `${type}: mutable aircraft performance`);
  return performance;
}

function certifyRunwayHolds(
  airport: Airport,
  geometry: ReturnType<typeof createAirportGeometry>,
) {
  const check = (point: Point, location: string) =>
    assert(
      geometry.clearOfRunways(point),
      `Airport ${airport.code}: hold at ${location} enters a protected runway`,
    );
  for (const { taxi, crossings, segments } of geometry.groundPaths()) {
    for (const { runway, from } of crossings)
      check(taxi[from], `crossing ${runway}`);
    check(taxi.at(-1)!, `departure taxi endpoint via ${segments.at(-1)}`);
  }
  for (const [segment, points] of Object.entries(
    airport.ground?.segments ?? {},
  )) {
    const runway = airport.ground?.crossings?.[segment];
    if (runway) check(points[0], `${segment} crossing ${runway}`);
  }
  for (const runway of Object.keys(airport.directions)) {
    const entries = geometry.departureEntries(runway);
    for (const entry of entries.length ? entries : [undefined])
      for (const point of geometry.departureQueue(runway, entry))
        check(point, `departure ${runway}${entry ? ' via ' + entry : ''}`);
    for (const exit of geometry.arrivalExits(runway))
      for (const { runway: target, hold } of exit.crossings)
        check(
          geometry.localToWorld(geometry.lane(runway), hold),
          `${runway} exit ${exit.name ?? exit.exit[0][0]} crossing ${target}`,
        );
  }
}

export function certifyAirport(airport: Airport) {
  const { code, name, city, frequency, departure, directions, ground, view } =
    airport;
  const station = `Airport ${code}`;
  assert(
    [code, name, city, frequency, departure].every((value) => value.trim()),
    station,
  );
  assert(
    [view.x, view.z, view.height, view.pan, view.mobilePan, view.zoom].every(
      Number.isFinite,
    ),
    `${station}: invalid view`,
  );
  assert(view.height > 0 && view.zoom > 0, `${station}: invalid view`);

  defineScenario({
    airport,
    id: 'airport-certification',
    title: name,
    brief: '',
    guide: '',
    intro: '',
    boardDate: '',
    date: '',
    active: Object.keys(directions),
    start: 0,
    duration: 1,
    approach: 64,
    checkIn: 1,
    bounds: { xMin: -1, xMax: 1, zMin: -1, zMax: 1 },
    traffic: [],
  });

  const geometry = createAirportGeometry(airport);
  for (const path of geometry.taxiPaths())
    assert(
      path.flat().every(Number.isFinite),
      `${station}: nonfinite taxi path`,
    );
  for (const [runway, direction] of Object.entries(directions)) {
    if (direction.visualApproach !== undefined)
      assert(
        /^[A-Za-z]+(?: [A-Za-z]+){0,5}$/.test(direction.visualApproach),
        `${station}: invalid visual approach name for ${runway}`,
      );
    const lane = geometry.lane(runway);
    assert(lane);
    const entries = geometry.departureEntries(runway);
    for (const entry of entries.length ? entries : [undefined]) {
      const points = geometry.departureQueue(runway, entry);
      const area = geometry.protectedArea(runway);
      assert(
        points.every(
          (point, i) =>
            !geometry.onRunway(area, point) &&
            (!i ||
              !geometry.segmentThrough(area, points[i - 1], point, area.clear)),
        ),
        `${station}: departure queue enters runway ${runway} before clearance${entry ? ' via ' + entry : ''}`,
      );
    }
    const other = Object.entries(directions).filter(
      ([id, candidate]) =>
        candidate.pavement === direction.pavement && id !== runway,
    );
    assert(
      other.length <= 1,
      `${station}: more than two directions on ${direction.pavement}`,
    );
    if (other.length) {
      const [[id, reciprocal]] = other;
      const number = (((Number(runway.slice(0, 2)) + 17) % 36) + 1)
        .toString()
        .padStart(2, '0');
      const side = { L: 'R', R: 'L', C: 'C' }[runway[2]] ?? '';
      assert.equal(
        id,
        number + side,
        `${station}: improper reciprocal for ${runway}`,
      );
      assert.notEqual(
        !!direction.reverse,
        !!reciprocal.reverse,
        `${station}: reciprocal directions face the same way`,
      );
    }
    for (const exit of Object.keys(direction.routes?.exits ?? {}))
      assert(
        /^[A-Z]+\d*$/.test(exit),
        `${station}: unsupported taxiway ${exit}`,
      );
  }
  certifyRunwayHolds(airport, geometry);
  if (!ground) return;
  for (const [runway, exits] of Object.entries(ground.arrivals ?? {}))
    for (const exit of Object.keys(exits))
      for (const [id, stand] of Object.entries(ground.stands))
        if (stand.parking) geometry.groundArrivalOptions(runway, exit, id);
  for (const [segment, runway] of Object.entries(ground.crossings ?? {})) {
    assert(
      Object.hasOwn(ground.segments, segment),
      `${station}: missing crossing segment ${segment}`,
    );
    assert(
      Object.hasOwn(directions, runway),
      `${station}: unknown crossing runway ${runway}`,
    );
  }
}

function validWeather(r: import('../environment/conditions.ts').WeatherReport) {
  return (
    r.windDirection >= 0 &&
    r.windDirection <= 360 &&
    Number.isFinite(r.windSpeed) &&
    r.windSpeed >= 0 &&
    (r.gust === undefined ||
      (Number.isFinite(r.gust) && r.gust >= r.windSpeed)) &&
    Number.isFinite(r.visibilitySM) &&
    r.visibilitySM > 0 &&
    Number.isFinite(r.ceiling) &&
    r.ceiling >= 0 &&
    r.cloud >= 0 &&
    r.cloud <= 1 &&
    r.rain >= 0 &&
    r.rain <= 1
  );
}
function certifyWeather(mission: Mission) {
  const { id, start, duration, recordedSchedule } = mission;
  if (mission.weatherReports) {
    assert(
      !recordedSchedule && mission.weatherReports[0]?.at <= start,
      id + ' needs opening weather for a fixed shift',
    );
    let previous = -Infinity;
    for (const r of mission.weatherReports) {
      assert(
        Number.isFinite(r.at) &&
          r.at > previous &&
          r.at < start + duration &&
          validWeather(r),
        id + ' invalid weather report',
      );
      previous = r.at;
    }
  }
}
export function certifyMission(mission: Mission) {
  const { id, duration, start, checkIn, bounds, recordedSchedule } = mission;
  assert(
    Number.isFinite(start) && Number.isFinite(duration) && duration > 0,
    `${id}: invalid shift time`,
  );
  assert(
    Number.isFinite(checkIn) && checkIn > 0,
    `${id}: invalid check-in distance`,
  );
  assert(
    Object.values(bounds).every(Number.isFinite) &&
      bounds.xMin < bounds.xMax &&
      bounds.zMin < bounds.zMax,
    `${id}: invalid radar bounds`,
  );

  certifyWeather(mission);
  const allFlights = recordedSchedule
    ? buildScheduleWindow(mission, 0, MINUTES_PER_DAY)
    : mission;
  if (recordedSchedule) {
    assert(recordedSchedule.timeZoneLabel.trim(), `${id}: missing time zone`);
    assert(
      recordedSchedule.flights.length > 0,
      `${id}: empty recorded schedule`,
    );
    const occupiedMinutes = new Map<number, string[]>();
    for (const flight of recordedSchedule.flights) {
      assert(
        Number.isFinite(flight.second) &&
          flight.second >= 0 &&
          flight.second < MINUTES_PER_DAY * 60,
        `${id}: invalid recorded time for ${flight.id}`,
      );
      assert(
        Number.isFinite(flight.due),
        `${id}: invalid spawn time for ${flight.id}`,
      );
      const minute = Math.floor(flight.second / 60);
      const ids = occupiedMinutes.get(minute) ?? [];
      ids.push(flight.id);
      occupiedMinutes.set(minute, ids);
    }
    for (const preset of recordedSchedule.presets) {
      assert(
        preset.label.trim() && isScheduleWindow(preset.start, preset.minutes),
        `${id}: invalid schedule preset ${preset.label}`,
      );
      assert(
        buildScheduleWindow(mission, preset.start, preset.minutes).seeds.length,
        `${id}: empty schedule preset ${preset.label}`,
      );
    }
    // The full day already validates every aircraft and route. Each shorter
    // window changes which flights appear and when they spawn.
    for (const [minute, expected] of occupiedMinutes) {
      const { traffic, duration } = scheduleWindowTraffic(
        recordedSchedule,
        minute,
        1,
      );
      assert.deepEqual(
        traffic.map((f) => f.id).sort(),
        expected.sort(),
        `${id}: wrong flights at minute ${minute}`,
      );
      for (const flight of traffic)
        assert(
          flight.due >= 0 && flight.due < duration,
          `${id}: ${flight.id} spawns outside minute ${minute}'s window`,
        );
    }
    assert.equal(
      allFlights.seeds.length,
      recordedSchedule.flights.length,
      `${id}: unplayable recorded flights`,
    );
  }

  for (const [id, flight] of Object.entries(allFlights.fleet)) {
    certifyAircraftType(flight.type);
    if (flight.appearance) {
      const appearance = resolveAppearance(flight.appearance);
      assert(
        appearance?.equipment === flight.appearance.equipment,
        `${mission.id}: unknown mesh for ${id}`,
      );
      assert.equal(
        appearance?.livery,
        flight.appearance.livery,
        `${mission.id}: unknown or incompatible paint for ${id}`,
      );
      certifyAircraftType(equipment[appearance.equipment].type);
    }
  }
  certifyTraffic(allFlights);
}

export function certifyContent() {
  for (const {
    type,
    airframe,
    equipment = {},
    liveries = {},
  } of aircraftDefinitions) {
    certifyAircraftType(type);
    assert(airframe.trim(), `${type}: missing airframe`);
    for (const [id, mesh] of Object.entries(equipment))
      assert(mesh.uv.trim(), `${type}: missing UV mapping for ${id}`);
    for (const [id, paint] of Object.entries(liveries))
      assert(
        paint.uv.trim() && paint.scheme.trim(),
        `${type}: incomplete paint ${id}`,
      );
  }
  for (const airport of airports.values()) certifyAirport(airport);
  for (const mission of missions.values()) certifyMission(mission);
}
