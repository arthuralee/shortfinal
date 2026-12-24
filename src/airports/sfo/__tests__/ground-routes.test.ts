import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import type { Point } from '../../../simulation/types.ts';
import { createAirportGeometry } from '../../geometry.ts';
import { sfo } from '../airport.ts';
import legacyArrivals from './legacy-arrival-geometry.json' with { type: 'json' };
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
        const options = geometry.groundArrivalOptions(runway, name, stand);
        assert.ok(options.length, `${runway} ${name} to ${stand}`);
        for (const { taxi, parking, segments, label } of options) {
          const id = `${runway} ${name} to ${stand} via ${label}`;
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
          assert.ok(turn <= 100, `${id} turns ${turn.toFixed(1)}°`);
          for (const segment of segments) {
            assert.equal(ground.crossings?.[segment], undefined, id);
            pavedSegments.add(segment);
          }
        }
        checked++;
      }
    }
  }
  assert.equal(checked, 45);
  for (const segment of pavedSegments)
    assertPaved(ground.segments[segment], segment);
});

test(`SFO retains the 45 arrival paths from ${legacyArrivals.revision}`, () => {
  const traces = legacyArrivals.segments as Record<string, Point[]>;
  let checked = 0;
  for (const [runway, exits] of Object.entries(legacyArrivals.exits)) {
    for (const [exit, { start, stands }] of Object.entries(exits)) {
      for (const [stand, segments] of Object.entries(stands)) {
        const taxi = [start, ...segments.flatMap((id) => traces[id].slice(1))];
        const parking = traces[segments.at(-1)!].length - 1;
        assert.ok(
          geometry
            .groundArrivalOptions(runway, exit, stand)
            .some(
              (option) =>
                option.parking === parking &&
                isDeepStrictEqual(option.taxi, taxi),
            ),
          `${runway} ${exit} to ${stand}`,
        );
        checked++;
      }
    }
  }
  assert.equal(checked, 45);
});

test('SFO southern stands offer both crossing and perimeter routes to runway 28L', () => {
  for (const [stand, prefix] of [
    ['concourse-a', 'M4 M1 A Y A'],
    ['concourse-b-north', 'Y A'],
    ['concourse-b-south', 'A'],
  ]) {
    const routes = geometry.groundDepartureOptions(stand, '28L');
    for (const connector of ['G L', 'G B']) {
      const label = `${prefix} ${connector} F F2`;
      const route = routes.find((option) => option.label === label);
      assert.ok(route, `${stand} via ${label}`);
      assert.deepEqual(
        route.crossings.map(({ runway }) => runway),
        ['01L', '01R'],
      );
    }
    assert.ok(
      routes.some(({ crossings }) => !crossings.length),
      stand,
    );
  }
});

test('SFO 28L defaults to the full-length Charlie hold with Foxtrot Two as an alternate', () => {
  const lane = geometry.lane('28L');
  const stand = 'jetblue-stand';
  const options = geometry.groundDepartureOptions(stand, '28L');
  const [charlie] = options;
  const foxtrotTwo = options.find(({ entry }) => entry === 'F2');
  assert.ok(foxtrotTwo);
  assert.deepEqual(geometry.departureEntries('28L'), ['C', 'F2']);
  assert.equal(geometry.groundDeparture(stand, '28L'), charlie);
  assert.equal(charlie.entry, 'C');
  assert.equal(charlie.isDefaultEntry, true);
  assert.equal(foxtrotTwo.isDefaultEntry, false);
  assert.ok(foxtrotTwo.length < charlie.length);

  assert.deepEqual(charlie.taxi.at(-1), ground.segments.C28L[0]);
  assert.ok(charlie.crossings.every(({ runway }) => runway !== '28L'));
  const to28R = geometry.groundDeparture(stand, '28R')!;
  const crossing = to28R.crossings.at(-1)!;
  assert.equal(crossing.runway, '28L');
  assert.deepEqual(to28R.taxi[crossing.from], charlie.taxi.at(-1));

  const lineup = geometry.lineEntry(lane);
  const alternateLineup = geometry.lineEntry(lane, undefined, 'F2');
  assert.ok(lane.len - lineup.at(-1)![0] < 80);
  assert.ok(lineup.at(-1)![0] - alternateLineup.at(-1)![0] > 150);
  for (const route of options) {
    const lineup = geometry
      .lineEntry(lane, undefined, route.entry)
      .map((point) => geometry.localToWorld(lane, point));
    assert.ok(sharpestTurn([...route.taxi, ...lineup]) <= 100, route.label);
  }
});

test('SFO arrivals can leave Bravo through Delta or use the terminal-side connectors', () => {
  for (const [runway, exit] of [
    ['28L', 'E'],
    ['28L', 'T'],
    ['28R', 'T'],
  ]) {
    const labels = geometry
      .groundArrivalOptions(runway, exit, 'concourse-e')
      .map(({ label }) => label);
    assert.equal(labels[0], 'B D A');
    assert.ok(labels.includes('B K A'));
  }
  for (const [stand, labels] of [
    ['concourse-f-long', ['B B1', 'B B5 A']],
    ['concourse-f-short', ['B K', 'B B1 A', 'B B5 A']],
    ['concourse-g', ['B B4', 'B B5']],
  ] as const) {
    const options = geometry.groundArrivalOptions('28L', 'D', stand);
    assert.deepEqual(
      new Set(options.map(({ label }) => label)),
      new Set(labels),
    );
  }
});

test('SFO departure alternatives and staging routes avoid reversals', () => {
  for (const { taxi } of geometry.groundPaths()) {
    const turn = sharpestTurn(taxi);
    assert.ok(turn <= 100, `Route from ${taxi[0]} turns ${turn.toFixed(1)}°`);
  }
});

test('Practice Golf, Foxtrot and perimeter routes preserve crossing order through Charlie', () => {
  const standId = 'jetblue-stand';

  for (const runway of ['28L', '28R']) {
    const charlie = runway === '28R' ? ['28L'] : [];
    const end = runway === '28R' ? 'C' : 'F2';
    for (const [label, expected] of [
      ['A G L F ' + end, ['01L', '01R']],
      ['A G B F ' + end, ['01L', '01R']],
      ['Y A L F ' + end, []],
      ['A L F ' + end, []],
    ] as const) {
      const selected = geometry
        .groundDepartureOptions(standId, runway)
        .find((route) => route.label === label);
      assert.ok(selected, `${label} to ${runway}`);
      assert.deepEqual(
        selected.crossings.map((crossing) => crossing.runway),
        [...expected, ...charlie],
        `${label} to ${runway}`,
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
