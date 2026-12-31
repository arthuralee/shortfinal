import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../../../simulation/types.ts';
import { createAirportGeometry } from '../../geometry.ts';
import { sfo } from '../airport.ts';
// FAA Airport Maps Taxiway, Apron and Runway features, with their original boundaries.
// Refresh with node scripts/build-sfo-route-evidence.mjs.
import faaEvidence from './faa-route-evidence.json' with { type: 'json' };

const geometry = createAirportGeometry(sfo);
const ground = sfo.ground!;

const namedTaxiway = /^[A-Z]+\d*$/;
const polygons = (faaEvidence as [string, Point[][]][]).map(([name, rings]) => {
  const xs = rings[0].map(([x]) => x);
  const zs = rings[0].map(([, z]) => z);
  return {
    name,
    rings,
    west: Math.min(...xs),
    east: Math.max(...xs),
    north: Math.min(...zs),
    south: Math.max(...zs),
  };
});

function inside([x, z]: Point, ring: Point[]) {
  let hit = false;
  for (const [i, [ax, az]] of ring.entries()) {
    const [bx, bz] = ring[(i + 1) % ring.length];
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az))
      hit = !hit;
  }
  return hit;
}

function pavementAt(point: Point) {
  const [x, z] = point;
  return new Set(
    polygons
      .filter(
        ({ rings: [outer, ...holes], west, east, north, south }) =>
          x >= west &&
          x <= east &&
          z >= north &&
          z <= south &&
          inside(point, outer) &&
          !holes.some((hole) => inside(point, hole)),
      )
      .map(({ name }) => name),
  );
}

const pavementSamples = new Map<string, ReturnType<typeof pavementAt>>();

function* sample(path: Point[]) {
  for (const [i, [bx, bz]] of path.slice(1).entries()) {
    const [ax, az] = path[i];
    const length = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(length / 2);
    for (let step = 0; step < steps; step++) {
      const t = (step + 0.5) / steps;
      const point: Point = [ax + (bx - ax) * t, az + (bz - az) * t];
      const key = point.join(',');
      let surfaces = pavementSamples.get(key);
      if (!surfaces) {
        surfaces = pavementAt(point);
        pavementSamples.set(key, surfaces);
      }
      yield { point, metres: length / steps, surfaces };
    }
  }
}

function assertPaved(path: Point[], id: string) {
  for (const { point, surfaces } of sample(path))
    assert.ok(surfaces.size, `${id} leaves FAA pavement at ${point}`);
}

function assertDepartureTaxi(
  taxi: Point[],
  crossings: { from: number; to: number }[],
  id: string,
) {
  let from = 0;
  for (const crossing of crossings) {
    assertTaxiPavement(taxi.slice(from, crossing.from + 1), id);
    const trace = taxi.slice(crossing.from, crossing.to + 1);
    assertPaved(trace, id);
    assert.ok(
      [...sample(trace)].some(({ surfaces }) => surfaces.has('Runway')),
      `${id} has a crossing without FAA runway pavement`,
    );
    from = crossing.to;
  }
  assertTaxiPavement(taxi.slice(from), id);
}

function assertTaxiPavement(path: Point[], id: string) {
  for (const { point, surfaces } of sample(path))
    assert.ok(
      [...surfaces].some((surface) => surface !== 'Runway'),
      `${id} leaves FAA taxi/apron pavement outside a crossing at ${point}`,
    );
}

function observedTaxiways(path: Point[]) {
  const stretches: { name: string; metres: number }[] = [];
  let whiskey = 0;
  for (const { metres, surfaces } of sample(path)) {
    // FAA names joined by underscores denote junctions. Use exclusive
    // pavement to distinguish travel along a taxiway from passing its mouth.
    const taxiways = [...surfaces].filter(
      (value) => value !== 'UNK' && namedTaxiway.test(value),
    );
    if (taxiways.length !== 1) {
      if (surfaces.has('A_B_W')) whiskey += metres;
      continue;
    }
    const [name] = taxiways;
    const previous = stretches.at(-1);
    // Whiskey between Alpha and Bravo lies in the shared FAA junction
    // polygon. Passing the same polygon while staying on Alpha or Bravo
    // does not traverse Whiskey.
    if (previous?.name === 'A' && name === 'B' && whiskey >= 9)
      stretches.push({ name: 'W', metres: whiskey });
    whiskey = 0;
    if (previous?.name === name) previous.metres += metres;
    else stretches.push({ name, metres });
  }
  // Ignore short touches at polygon seams, including the end of Bravo's 01L queue.
  return stretches
    .filter(({ metres }) => metres >= 9)
    .map(({ name }) => name)
    .filter((name, i, names) => name !== names[i - 1]);
}

for (const stand of Object.keys(ground.stands)) {
  for (const runway of Object.keys(ground.stands[stand].departures)) {
    test(`SFO ${stand} departures to ${runway} follow the advertised FAA taxiways`, () => {
      const lane = geometry.lane(runway);
      for (const {
        label,
        entry,
        taxi,
        crossings,
        pushback,
      } of geometry.groundDepartureOptions(stand, runway)) {
        const id = `${stand} to ${runway} via ${label}`;
        assert.ok(label, id);
        assertTaxiPavement(pushback, id);
        assertDepartureTaxi(taxi, crossings, id);
        const lineup = geometry
          .lineEntry(lane, undefined, entry)
          .map((point) => geometry.localToWorld(lane, point));
        assertPaved([taxi.at(-1)!, ...lineup], id);
        const expected = label.split(/ via | /);
        // Charlie identifies the full-length entry at the crossing. The FAA
        // polygons label its approach side Foxtrot and the far side Charlie.
        if (entry === 'C') expected.pop();
        // The fixed lead-out from F11 to Bravo is published as B1 in FAA
        // pavement data and stays implicit in the selectable Bravo route.
        if (stand === 'concourse-f-long' && expected[0] === 'B')
          expected.unshift('B1');
        assert.deepEqual(observedTaxiways(taxi), expected, id);
      }
    });
  }
}

test('SFO F11 reaches 01L via Alpha–Mike or Bravo without a runway crossing', () => {
  const routes = geometry.groundDepartureOptions('concourse-f-long', '01L');
  for (const [label, taxiways] of [
    ['A M', ['A', 'M']],
    ['B', ['B1', 'B']],
  ] as const) {
    const route = routes.find((option) => option.label === label);
    assert.ok(route, label);
    assert.deepEqual(route.crossings, [], label);
    assert.deepEqual(observedTaxiways(route.taxi), taxiways, label);
  }
});

test('SFO staged departures follow FAA pavement from their start to lineup', () => {
  for (const runway of Object.keys(ground.staging ?? {})) {
    const [{ taxi, crossings }] = geometry.groundDepartureOptions(
      undefined,
      runway,
    );
    const lane = geometry.lane(runway);
    const lineup = geometry
      .lineEntry(lane)
      .map((point) => geometry.localToWorld(lane, point));
    assertDepartureTaxi(taxi, crossings, `${runway} staged departure`);
    assertPaved([taxi.at(-1)!, ...lineup], `${runway} staged lineup`);
  }
});

test('SFO full-length 28L and the route to 28R share the paved Charlie hold', () => {
  const charlie = geometry.groundDeparture('jetblue-stand', '28L')!;
  const across = geometry.groundDeparture(undefined, '28R')!;
  const [{ from, to }] = across.crossings;
  assert.deepEqual(charlie.taxi.at(-1), across.taxi[from]);
  const crossing = [...sample(across.taxi.slice(from, to + 1))];
  assert.ok(crossing.some(({ surfaces }) => surfaces.has('Runway')));
  assert.ok(crossing.some(({ surfaces }) => surfaces.has('C')));
  assertPaved(across.taxi.slice(from, to + 1), 'Charlie crossing');
});

test('Every SFO arrival option follows FAA pavement and its advertised taxiways', () => {
  for (const runway of Object.keys(sfo.directions)) {
    const lane = geometry.lane(runway);
    for (const { name, exit, crossings, ground: tail } of geometry.arrivalExits(
      runway,
    )) {
      assert.ok(name);
      const exitPath = [
        ...exit,
        ...crossings.flatMap(({ points, after }) => [...points, ...after]),
        ...tail,
      ].map((point) => geometry.localToWorld(lane, point));
      assertPaved(exitPath, `${runway} arrival exit ${name}`);
      const stands = Object.keys(ground.stands).filter((stand) =>
        stand.startsWith('concourse-'),
      );
      for (const stand of stands) {
        for (const {
          taxi,
          parking,
          label,
          segments,
        } of geometry.groundArrivalOptions(runway, name, stand)) {
          const id = `${runway} ${name} arrival to ${stand} via ${label}`;
          assert.ok(label, id);
          assertTaxiPavement(taxi, id);
          const observed = observedTaxiways(taxi.slice(0, -parking));
          // Near the D exits Bravo and K share the entire first leg in the
          // FAA polygons. Confirm Bravo by its presence in that junction.
          if (name === 'D' && observed[0] === 'K') {
            assert.ok(
              [...sample(ground.segments[segments[0]])].every(({ surfaces }) =>
                [...surfaces].some((surface) =>
                  surface.split('_').includes('B'),
                ),
              ),
              id,
            );
            observed.unshift('B');
          }
          assert.deepEqual(observed, label.split(' '), id);
        }
      }
    }
  }
});
