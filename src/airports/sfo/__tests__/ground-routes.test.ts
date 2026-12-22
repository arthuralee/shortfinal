import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../../../simulation/types.ts';
import { createAirportGeometry } from '../../geometry.ts';
import { sfo } from '../airport.ts';
import {
  SFO_APRON_PAVEMENT,
  SFO_TAXI_PAVEMENT,
} from '../scenery/terrain/sfo-pavement.ts';

const geometry = createAirportGeometry(sfo);
const ground = sfo.ground!;
const pavement = [...SFO_TAXI_PAVEMENT, ...SFO_APRON_PAVEMENT];

function inside([x, z]: Point, ring: number[][]) {
  let hit = false;
  for (const [i, [ax, az]] of ring.entries()) {
    const [bx, bz] = ring[(i + 1) % ring.length];
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az))
      hit = !hit;
  }
  return hit;
}

function sharpestTurn(path: Point[]) {
  const points = path.filter(
    ([x, z], i) => i === 0 || x !== path[i - 1][0] || z !== path[i - 1][1],
  );
  let largest = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, z] = points[i];
    const [ax, az] = [x - points[i - 1][0], z - points[i - 1][1]];
    const [bx, bz] = [points[i + 1][0] - x, points[i + 1][1] - z];
    const cross = Math.abs(ax * bz - az * bx);
    const dot = ax * bx + az * bz;
    largest = Math.max(largest, (Math.atan2(cross, dot) * 180) / Math.PI);
  }
  return largest;
}

function assertPaved(path: Point[], label: string) {
  for (const [i, [bx, bz]] of path.slice(1).entries()) {
    const [ax, az] = path[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
    for (let step = 0; step <= steps; step++) {
      const point: Point = [
        ax + ((bx - ax) * step) / steps,
        az + ((bz - az) * step) / steps,
      ];
      assert.ok(
        pavement.some(
          ([outer, ...holes]) =>
            inside(point, outer) && !holes.some((hole) => inside(point, hole)),
        ),
        `${label} leaves the pavement at ${point}`,
      );
    }
  }
}

test('SFO 01L stand routes turn onto the queue on paved centerlines without a crossing', () => {
  const runway = geometry.lane('01L');
  const lineup = geometry
    .lineEntry(runway)
    .map((point) => geometry.localToWorld(runway, point));
  const stands = Object.entries(ground.stands).filter(
    ([, stand]) => stand.departures['01L'],
  );
  for (const id of ['concourse-a', 'concourse-d', 'concourse-c'])
    assert.ok(ground.stands[id]?.departures['01L']?.length, id);
  for (const [id] of stands) {
    const route = geometry.groundDeparture(id, '01L')!;
    assert.deepEqual(route.crossings, [], id);
    const turn = sharpestTurn([...route.taxi, ...lineup]);
    assert.ok(turn <= 55, `${id} turns ${turn.toFixed(1)}°`);
    assertPaved(route.taxi, id);
  }
});

test('each SFO exit connects to all concourse stands on paved routes with a Ramp handoff', () => {
  const stands = Object.keys(ground.stands).filter((id) =>
    id.startsWith('concourse-'),
  );
  const pavedSegments = new Set<string>();
  const parkingByStand = new Map<string, Point[]>();
  let checked = 0;
  for (const runway of Object.keys(sfo.directions)) {
    const lane = geometry.lane(runway);
    for (const { name, ground: tail } of geometry.arrivalExits(runway)) {
      assert.ok(name);
      const groundTail = tail.map((point) =>
        geometry.localToWorld(lane, point),
      );
      for (const stand of stands) {
        const id = `${runway} ${name} to ${stand}`;
        const { taxi, parking } = geometry.groundArrival(runway, name, stand);
        assert.deepEqual(taxi[0], groundTail.at(-1), id);
        assert.deepEqual(
          taxi.at(-1),
          ground.segments[ground.stands[stand].pushback][0],
          id,
        );
        assert.ok(parking > 0 && taxi.length - parking > 1, id);
        const park = taxi.slice(-parking - 1);
        assert.deepEqual(park, parkingByStand.get(stand) ?? park, id);
        parkingByStand.set(stand, park);
        const turn = sharpestTurn([...groundTail.slice(-2, -1), ...taxi]);
        assert.ok(turn <= 80, `${id} turns ${turn.toFixed(1)}°`);
        for (const segment of ground.arrivals![runway][name][stand]) {
          assert.equal(ground.crossings?.[segment], undefined, id);
          pavedSegments.add(segment);
        }
        checked++;
      }
    }
  }
  assert.equal(checked, 45);
  for (const segment of pavedSegments)
    assertPaved(ground.segments[segment], segment);
});

test('SFO departure alternatives and staging routes avoid reversals', () => {
  for (const { taxi } of geometry.groundPaths()) {
    const turn = sharpestTurn(taxi);
    assert.ok(turn <= 100, `Route from ${taxi[0]} turns ${turn.toFixed(1)}°`);
  }
});

test('Practice Golf, Foxtrot and perimeter routes preserve crossing order through Charlie', () => {
  const standId = 'jetblue-stand';
  const stand = ground.stands[standId];
  for (const runway of ['28L', '28R']) {
    const charlie = runway === '28R' ? ['28L'] : [];
    for (const segment of ['g01L', 'f01L', 'L2']) {
      const option = stand.departures[runway]?.find((path) =>
        path.includes(segment),
      );
      assert.ok(option, `${segment} to ${runway}`);
      const selected = createAirportGeometry({
        ...sfo,
        ground: {
          ...ground,
          stands: {
            ...ground.stands,
            [standId]: { ...stand, departures: { [runway]: [option] } },
          },
        },
      }).groundDeparture(standId, runway)!;
      assert.deepEqual(
        selected.crossings.map((crossing) => crossing.runway),
        [...(segment === 'L2' ? [] : ['01L', '01R']), ...charlie],
        `${segment} to ${runway}`,
      );
    }
    const route = geometry.groundDeparture(standId, runway)!;
    assert.deepEqual(
      route.taxi[route.crossings[0]?.from],
      ground.segments.g01L[0],
      `Default route to ${runway} uses Golf`,
    );
  }
  assert.deepEqual(geometry.groundDeparture(undefined, '01R')!.crossings, []);
  assert.deepEqual(
    geometry
      .groundDeparture(undefined, '28R')!
      .crossings.map((crossing) => crossing.runway),
    ['28L'],
  );
});
