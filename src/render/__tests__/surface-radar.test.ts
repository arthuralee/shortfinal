import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { valleyExpansion } from '../../certification/fixtures/valley.ts';
import type { Point } from '../../simulation/types.ts';
import sfoScenery from '../../airports/sfo/scenery/index.ts';
import { setScenery } from '../scenery.ts';
import { radarProjection } from '../view-math.ts';
import { runwayDiagram } from '../runway-diagram.ts';
import { pickRadarTarget } from '../radar-view.ts';
import { practice } from '../../airports/sfo/scenarios/practice.scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import { surfaceMap } from '../surface-radar.ts';

test('surface map frames the airfield and draws the traced arrival crossing connectors', () => {
  const { airport, bounds } = valleyExpansion;
  const map = surfaceMap(airport);
  assert.equal(surfaceMap(airport), map);
  assert.ok(map.bounds.xMax - map.bounds.xMin < bounds.xMax - bounds.xMin);

  const geometry = createAirportGeometry(airport);
  const runway = geometry.lane('27');
  const exit = geometry.arrivalExits('27')[0];
  assert.equal(exit.crossings.length, 2);
  const connectors = exit.crossings.flatMap(({ points }) =>
    points.map((point) => geometry.localToWorld(runway, point)),
  );
  const { lines, g } = recordingContext();
  map.radar({
    g,
    project: (x, z) => [x, z],
    scale: 1,
    w: 500,
    h: 200,
  });
  const tracedExit = lines.find((points) =>
    connectors.every(([x, z]) =>
      points.some((point) => point[0] === x && point[1] === z),
    ),
  );
  assert.ok(tracedExit);
  assert.deepEqual(
    tracedExit.at(-1),
    geometry.localToWorld(runway, exit.ground[0]),
  );
});

function recordingContext() {
  const names = new Set<string>();
  const lines: Point[][] = [];
  const paths = {
    beginPath() {
      lines.push([]);
    },
    lineTo(x: number, y: number) {
      lines.at(-1)!.push([x, y]);
    },
    closePath() {},
    fill() {},
    stroke() {},
    fillRect() {},
    moveTo() {},
    fillText(name: string) {
      names.add(name);
    },
    strokeText() {},
    save() {},
    restore() {},
  };
  return { g: paths as unknown as CanvasRenderingContext2D, lines, names };
}

test('Surface draws the registered SFO pavement and names at phone and desktop sizes', () => {
  const { airport, surface } = sfoScenery;
  const basic = surfaceMap(airport);
  setScenery(airport, sfoScenery);
  const map = surfaceMap(airport);
  assert.notEqual(map, basic);
  assert.equal(surfaceMap(airport), map);
  const ends = runwayDiagram(airport).flatMap(({ left, right }) => [
    left,
    right,
  ]);
  for (const [w, h] of [
    [360, 174],
    [480, 234],
  ]) {
    const { g, lines, names } = recordingContext();
    const projection = radarProjection(w, h, map.bounds);
    map.radar({ g, ...projection, w, h });
    for (const polygon of surface.taxiways) {
      const projected = polygon
        .flat()
        .map(([x, z]) => projection.project(x, z));
      assert.ok(
        projected.every(([x, y]) => x >= 0 && x <= w && y >= 0 && y <= h),
      );
      assert.ok(
        lines.some(
          (path) =>
            path.length === projected.length &&
            path.every(
              ([x, y], i) => x === projected[i][0] && y === projected[i][1],
            ),
        ),
        'missing taxiway pavement',
      );
    }
    for (const name of [...ends, 'A', 'C', 'D', 'F', 'G', 'L'])
      assert.ok(names.has(name), name);
  }
  const { g, names } = recordingContext();
  const w = 480,
    h = 234;
  const [, x, z] = surface.labels.find(([name]) => name === 'B3')!;
  const zoom = 4;
  const [px, py] = radarProjection(w, h, map.bounds, { zoom }).project(x, z);
  const p = radarProjection(w, h, map.bounds, {
    zoom,
    dx: 0.5 - px / w,
    dy: 0.5 - py / h,
  });
  map.radar({ g, ...p, w, h });
  assert.ok(names.has('B3'));
});

test('Surface aligns the longest runway to a scope axis with a shared scale', () => {
  const { airport } = sfoScenery;
  const { project, scale, rotation } = radarProjection(
    620,
    450,
    surfaceMap(airport).bounds,
  );
  assert.ok(rotation < -0.4 && rotation > -0.6);
  for (const { a, b, left } of runwayDiagram(airport)) {
    const [x1, y1] = project(...a),
      [x2, y2] = project(...b);
    assert.ok(
      Math.abs(
        Math.hypot(x2 - x1, y2 - y1) / scale -
          Math.hypot(b[0] - a[0], b[1] - a[1]),
      ) < 1e-6,
    );
    if (left.startsWith('01')) assert.ok(Math.abs(x1 - x2) < 2);
    else assert.ok(Math.abs(y1 - y2) < 2);
  }
  const valley = valleyExpansion.airport;
  const far = valley.pavements.far;
  const valleyProjection = radarProjection(620, 450, surfaceMap(valley).bounds);
  assert.ok(valleyProjection.rotation < 0 && valleyProjection.rotation > -0.1);
  assert.ok(
    Math.abs(
      valleyProjection.project(...far.start)[1] -
        valleyProjection.project(...far.end)[1],
    ) < 1e-6,
  );
});

test('selection shows the runway hold through a crossing and the assigned stand after landing', () => {
  const { airport } = practice;
  const map = surfaceMap(airport);
  const aircraft = createTower(practice).fresh('combined').planes;
  const departure = aircraft['UNITED 234'];
  const hold = createAirportGeometry(airport)
    .departureQueue(departure.rwy)
    .at(-1);
  const target = { point: hold, label: 'RWY 28L · C' };
  assert.deepEqual(map.destination(departure), target);
  assert.deepEqual(
    map.destination({
      ...departure,
      phase: 'holdingCross',
      nextCrossingRunway: '01L',
    }),
    target,
  );
  assert.equal(map.destination({ ...departure, phase: 'rolling' }), undefined);

  const arrival = aircraft['SINGAPORE 32'];
  assert.equal(map.destination(arrival)?.label, 'RWY 28R');
  const ground = airport.ground!;
  const point =
    ground.segments[ground.stands[arrival.arrivalStand!].pushback][0];
  const landed = {
    ...arrival,
    y: 0,
    phase: 'vacated' as const,
    nextCrossingRunway: '28L',
  };
  assert.deepEqual(map.destination(landed), { point, label: 'STAND' });
  assert.deepEqual(
    map.destination({
      ...landed,
      arrivalGate: { match: 'flight-number', gate: 'A7' },
    }),
    { point, label: 'GATE A7' },
  );
  assert.equal(map.destination({ ...landed, phase: 'parked' }), undefined);
  assert.equal(map.destination({ ...arrival, phase: 'goaround' }), undefined);
});

test('reciprocal and perpendicular runways use their own thresholds and hold points', () => {
  const map = surfaceMap(valleyExpansion.airport);
  const plane = createTower(valleyExpansion).fresh().planes['valley-arrival'];
  assert.deepEqual(
    map.destination({ ...plane, rwy: '09', arrival: true, phase: 'final' }),
    { point: [170, 0], label: 'RWY 09' },
  );
  assert.deepEqual(
    map.destination({
      ...plane,
      rwy: '18',
      phase: 'holding',
      y: 0,
      arrival: false,
    }),
    {
      point: [675, 255],
      label: 'RWY 18',
    },
  );
  const taxi = {
    ...plane,
    arrival: true,
    rwy: '09',
    y: 0,
    phase: 'taxi' as const,
    motion: { ...plane.motion, route: [[100, 40] as Point] },
  };
  assert.equal(
    map.destination({ ...taxi, nextCrossingRunway: '18' }),
    undefined,
  );
  assert.deepEqual(map.destination(taxi), {
    point: [1450, -40],
    label: 'APRON',
  });
});

test('radar hits use the nearest symbol or its visible tag, independent of callsign', () => {
  const hits = [
    { id: 'flight-1', x: 25, y: 32, box: { x: 35, y: 10, w: 60, h: 14 } },
    { id: 'flight-2', x: 31, y: 30 },
  ];
  assert.equal(pickRadarTarget(hits, 30, 30), 'flight-2');
  assert.equal(pickRadarTarget(hits, 36, 21), 'flight-1');
  assert.equal(pickRadarTarget(hits, 110, 80), null);
});

test('long taxiways repeat at spaced positions, including beyond the primary label', () => {
  const { airport } = sfoScenery;
  setScenery(airport, sfoScenery);
  const map = surfaceMap(airport);
  const { g } = recordingContext();
  const labels: Point[] = [];
  g.fillText = (name, x, y) => {
    if (name === 'A') labels.push([x, y]);
  };
  const w = 700,
    h = 530;
  map.radar({
    g,
    ...radarProjection(w, h, map.bounds),
    w,
    h,
  });
  assert.ok(labels.length >= 3);
  for (const [i, [x, y]] of labels.entries())
    for (const [a, b] of labels.slice(i + 1))
      assert.ok(Math.hypot(a - x, b - y) >= 70);
});
