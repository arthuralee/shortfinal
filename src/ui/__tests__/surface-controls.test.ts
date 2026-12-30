import assert from 'node:assert/strict';
import { bindSurfaceGestures } from '../surface-gestures.ts';
import { layoutScopeLabel, radar } from '../../render/views.ts';
import { lakeExpansion } from '../../certification/fixtures/lake.ts';
import {
  radarProjection,
  clampViewZoom,
  TOWER_ZOOM,
  RADAR_ZOOM,
  cabMullions,
  cabSill,
} from '../../render/view-math.ts';
import { sfoBounds } from '../../airports/sfo/airport.ts';
import practice from '../../airports/sfo/scenarios/practice.scenario.ts';

const listen = new Map(),
  captured = [];
const el = {
  addEventListener: (name, cb) => listen.set(name, cb),
  setPointerCapture: (id) => captured.push(id),
  getBoundingClientRect: () => ({ left: 10, top: 20, width: 300, height: 180 }),
};
const taps = [],
  drags = [],
  pinches = [];
bindSurfaceGestures(el as unknown as HTMLCanvasElement, {
  tap: (p) => taps.push(p),
  pan: (...p) => drags.push(p),
  pinch: (scale, a, b) => pinches.push([scale, a, b]),
});
const fire = (name, id, x, y, pointerType = 'touch') =>
  listen.get(name)({
    type: name,
    pointerType,
    pointerId: id,
    clientX: x,
    clientY: y,
    button: 0,
  });
fire('pointerdown', 1, 12, 20);
fire('pointermove', 1, 22, 25);
assert.deepEqual(drags, [[10, 5]]);
fire('pointerdown', 2, 32, 25);
fire('pointermove', 2, 42, 25);
assert.deepEqual(pinches.at(-1), [
  2,
  { x: 27, y: 25, d: 10 },
  { x: 32, y: 25, d: 20 },
]);
fire('pointercancel', 2, 42, 25);
fire('pointermove', 1, 25, 26);
assert.deepEqual(
  drags.at(-1),
  [3, 1],
  'no drag jump when second finger leaves',
);
fire('lostpointercapture', 1, 25, 26);
fire('pointermove', 1, 30, 30);
assert.deepEqual(drags.at(-1), [3, 1]);
fire('pointerdown', 3, 80, 85, 'mouse');
fire('pointermove', 3, 73, 70, 'mouse');
fire('pointerup', 3, 73, 70, 'mouse');
assert.deepEqual(drags.at(-1), [-7, -15]);
assert.deepEqual(captured, [1, 2, 3]);
let prevented = 0;
const webkit = (name, scale) =>
  listen.get(name)({ scale, preventDefault: () => prevented++ });
webkit('gesturestart', 1);
webkit('gesturechange', 1.2);
webkit('gesturechange', 1.5);
webkit('gestureend', 1.5);
assert.deepEqual(
  pinches.slice(-2).map((p) => p[0]),
  [1.2, 1.25],
);
assert.deepEqual(pinches.at(-1).slice(1), [
  { x: 160, y: 110 },
  { x: 160, y: 110 },
]);
assert.equal(prevented, 4);
fire('pointerdown', 4, 40, 40);
webkit('gesturestart', 1);
webkit('gesturechange', 2);
assert.equal(pinches.length, 3, 'Safari and pointer events do not double-zoom');
fire('pointerup', 4, 40, 40);
fire('pointerdown', 5, 55, 50);
fire('pointerdown', 6, 75, 50);
fire('pointerup', 6, 75, 50);
fire('pointerup', 5, 55, 50);
fire('pointerdown', 7, 20, 20);
fire('pointermove', 7, 45, 45);
fire('pointerup', 7, 20, 20);
fire('pointerdown', 8, 70, 80);
fire('pointercancel', 8, 70, 80);
assert.deepEqual(taps, [], 'drag, pinch, and cancellation do not select');
fire('pointerdown', 9, 10, 14);
fire('pointerup', 9, 11, 13);
fire('pointerdown', 10, 41, 55, 'mouse');
fire('pointerup', 10, 41, 55, 'mouse');
assert.deepEqual(taps, [
  { x: 11, y: 13 },
  { x: 41, y: 55 },
]);

const w = 300,
  h = 145;
for (const [x, y] of [
  [0, 0],
  [w, 0],
  [0, h],
  [w, h],
  [w * 0.5, h * 0.5],
]) {
  const q = layoutScopeLabel(x, y, 40, w, h);
  assert(q && q.x >= 2 && q.y >= 2 && q.x + q.w <= w - 2 && q.y + q.h <= h - 2);
  const dx = Math.max(q.x - x, x - q.x - q.w, 0),
    dy = Math.max(q.y - y, y - q.y - q.h, 0);
  assert(Math.hypot(dx, dy) < 13, 'leader stays close to true marker');
  const nearChart = layoutScopeLabel(x, y, 40, w, h, [], 14, [q]);
  assert(nearChart, 'a taxiway name cannot suppress an aircraft tag');
  if (x === w * 0.5) assert.notDeepEqual(nearChart, q);
  const q2 = layoutScopeLabel(x, y, 40, w, h, [q]);
  if (x === w * 0.5) assert(q2 && JSON.stringify(q2) !== JSON.stringify(q));
  else if (q2) assert.notDeepEqual(q2, q); // An exact corner can only fit one label.
}

// Every candidate touches the chart, but only the right side covers a second name.
const crowded = layoutScopeLabel(150, 75, 40, w, h, [], 14, [
  { x: 100, y: 52, w: 100, h: 46 },
  { x: 160, y: 52, w: 32, h: 17 },
]);
assert(crowded && crowded.x < 150, 'prefer the least obstructed chart area');

for (const bounds of [sfoBounds, lakeExpansion.bounds]) {
  for (const [width, height] of [
    [660, 130],
    [140, 220],
    [420, 420],
  ]) {
    const a = radarProjection(width, height, bounds);
    const xStep = a.sx(500) - a.sx(0),
      zStep = a.sz(500) - a.sz(0);
    assert(xStep > 0 && zStep > 0, 'east to the right, north at the top');
    assert(
      Math.abs(xStep - zStep) < 1e-9,
      'one pixels-per-meter scale on both axes',
    );
    assert(a.sx(bounds.xMin) >= -1e-9 && a.sx(bounds.xMax) <= width + 1e-9);
    assert(a.sz(bounds.zMin) >= -1e-9 && a.sz(bounds.zMax) <= height + 1e-9);
    const b = radarProjection(width, height, bounds, {
      zoom: 12,
      dx: 0,
      dy: 0,
    });
    assert(Math.abs((b.sx(500) - b.sx(0)) / xStep - 12) < 1e-9);
  }
}
assert.equal(clampViewZoom(99, TOWER_ZOOM), 8);
assert.equal(clampViewZoom(99, RADAR_ZOOM), 12);
assert.equal(clampViewZoom(0.1, TOWER_ZOOM), 0.5);
assert.equal(clampViewZoom(0.1, RADAR_ZOOM), 0.5);

globalThis.devicePixelRatio = 1;
function draw(airport, coords, view, select = true) {
  const labels = [],
    paths = [];
  let current = [];
  const g = {
    setTransform() {},
    fillRect() {},
    strokeRect() {},
    arc() {},
    beginPath() {
      current = [];
    },
    moveTo(...p) {
      current.push(p);
    },
    lineTo(...p) {
      current.push(p);
    },
    closePath() {},
    setLineDash() {},
    strokeText() {},
    save() {},
    restore() {},
    fill() {},
    stroke() {
      paths.push(current);
    },
    measureText(s) {
      return { width: s.length * 6.6 };
    },
    fillText(...p) {
      labels.push(p);
    },
  };
  const canvas = {
    clientWidth: w,
    clientHeight: h,
    width: w,
    height: h,
    getContext: () => g,
  };
  const id = 'UNITED 234',
    s = {
      airport,
      planes: { [id]: { id, phase: 'final', heading: 0, ...coords } },
    };
  const hits = radar(
    canvas as unknown as HTMLCanvasElement,
    s as unknown as Parameters<typeof radar>[1],
    select ? id : null,
    view,
    airport === 'SFO' ? practice : lakeExpansion,
  );
  return { labels, paths, hits };
}
const approach = { x: -1050, z: 80, arrival: true, rwy: '09' };
const runwayLabel = (view, select = true) =>
  draw('LKE', approach, view, select).labels.find(
    ([text]) => text === 'RWY 09',
  );
assert.equal(runwayLabel({}, false), undefined);
const tag = runwayLabel({});
assert(tag, 'selecting an arrival marks its runway');
assert(
  Math.abs(runwayLabel({ dx: -0.1 })[1] - tag[1] + 30) < 1e-8,
  'runway marker follows the chart',
);
assert(
  runwayLabel({ dx: 1 })[1] < w - 30,
  'offscreen runway keeps a readable edge tag',
);
assert.equal(
  draw('LKE', approach, { dx: 1 }).hits.length,
  0,
  'offscreen tracks cannot be picked',
);
for (const [airport, coords] of [
  ['SFO', { x: 0, z: 0 }],
  ['LKE', { x: -1050, z: 0 }],
]) {
  const init = draw(airport, coords, { zoom: 1, dx: 0, dy: 0 }),
    panned = draw(airport, coords, { zoom: 1, dx: 0.12, dy: 0.08 });
  const label = (o) => o.labels.find((a) => a[0] === 'UAL234');
  assert(label(init) && label(panned));
  assert(
    Math.abs(label(panned)[1] - label(init)[1] - 36) < 1e-8,
    'label follows marker x',
  );
  assert(
    Math.abs(label(panned)[2] - label(init)[2] - 11.6) < 1e-8,
    'label follows marker y',
  );
  assert(
    !label(draw(airport, coords, { zoom: 2, dx: 1, dy: 1 })),
    'no ghost label from offscreen aircraft',
  );
}
console.log(
  'PASS: shared mouse drag, touch pinch, Safari pinch, capture release, equal north-up scale, deeper zoom, and anchored/clipped radar labels for both airports.',
);

const frame = (heading, tilt = 0, focal = 540) =>
  cabMullions({ w: 1100, h: 430, heading, tilt, focal });
const midX = (post) =>
  post.flatMap(([x]) => [x]).reduce((a, b) => a + b, 0) / post.length;
const first = frame(0),
  second = frame(0.1);
assert(first.length >= 2 && second.length >= 2);
assert(
  midX(second[0]) < midX(first[0]),
  'panning right moves the same post left',
);
assert.deepEqual(
  frame(0.1 + 2 * Math.PI).map((p) => p.flat().map((x) => x.toFixed(5))),
  second.map((p) => p.flat().map((x) => x.toFixed(5))),
  'full turns wrap continuously',
);
const widest = (post) =>
  Math.max(...post.map(([x]) => x)) - Math.min(...post.map(([x]) => x));
assert(
  widest(frame(0.03, 0, 1080)[0]) > widest(frame(0.03)[0]),
  'zoom magnifies nearby frame as well as the airport',
);
assert.notDeepEqual(
  frame(0.1, -0.35),
  second,
  'vertical panning changes frame perspective',
);
const sill = (posts) => cabSill(posts, 1100, 320, 42);
assert.notDeepEqual(sill(first), sill(second), 'the sill follows the posts');
const slantedPost: [number, number][] = [
  [0, 0],
  [2, 0],
  [102, 100],
  [100, 100],
];
const [, [cornerX, cornerY]] = cabSill([slantedPost], 1000, 10, 40);
assert(Math.abs(cornerX - (11 + cornerY)) < 1e-6);
for (let h = -Math.PI; h <= Math.PI; h += 0.055)
  for (const t of [-0.42, 0, 0.3])
    for (const f of [160, 620, 3600]) {
      const posts = frame(h, t, f);
      assert(
        posts.flat(2).every(Number.isFinite),
        'pane coordinates stay finite at every view limit',
      );
      const edge = sill(posts);
      assert(
        edge.every(
          ([x, y], i) =>
            x >= (edge[i - 1]?.[0] ?? 0) && x <= 1100 && y >= 0 && y <= 42,
        ),
        'the sill covers the desk without folding at every view limit',
      );
    }
console.log(
  'PASS: tower mullions and sill stay aligned through pans, tilt, zoom, and full turns.',
);

const { trackMetrics, radarRangeNm } =
  await import('../../render/radar-style.ts');
assert.deepEqual(
  trackMetrics({ phase: 'final', y: 100, spd: 70, groundSpeed: 0 }),
  { speed: 70, text: '328FT 136KT' },
);
assert.deepEqual(
  trackMetrics({ phase: 'taxi', y: 0, spd: 0, groundSpeed: 10 }),
  { speed: 10, text: 'GND 19KT' },
);
assert.deepEqual(
  trackMetrics({ phase: 'holding', y: 0, spd: 0, groundSpeed: 0 }),
  { speed: 0, text: 'GND' },
);
assert.equal(radarRangeNm(0.03, false), 1);
assert.equal(radarRangeNm(0.12, false), 0.25);
const detailed = draw(
  'SFO',
  { x: 0, z: 0, y: 100, spd: 70 },
  { zoom: 1, dx: 0, dy: 0 },
);
assert(detailed.labels.some(([label]) => label === '328FT 136KT'));
assert(detailed.labels.some(([label]) => label.endsWith(' NM / RING')));
assert(detailed.labels.some(([label]) => label === '000'));
console.log(
  'PASS: actual NM ring spacing, true bearing marks, and live altitude/speed tags.',
);
