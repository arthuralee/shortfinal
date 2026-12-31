import { SFO_DETAIL } from '../../airports/sfo/scenery/terrain/sfo-detail.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import {
  SFO_ORTHO,
  elevationAt,
} from '../../airports/sfo/scenery/terrain/sfo-terrain.ts';
import { sfo } from '../../airports/sfo/airport.ts';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { SFO_TAXI_PAVEMENT } from '../../airports/sfo/scenery/terrain/sfo-pavement.ts';
import { fleet } from '../../debug/fleet-catalog.ts';
const SFO_RUNWAYS = sfo.pavements;
const geometry = createAirportGeometry(sfo);
const {
  groundDeparture,
  groundDepartureOptions,
  groundPaths: sfoGroundPaths,
  lane,
  taxiPaths: sfoTaxiPaths,
  worldToLocal,
} = geometry;
// Type checking runs before the Sites build. Load the actual bundle only at test time.
const bundle = new URL('../../../dist/server/index.js', import.meta.url);
const { default: worker }: typeof import('../../server/sites.ts') =
  await import(bundle.href);
const req = (path: string, method = 'GET') =>
  worker.fetch(
    new Request('https://short-final.example' + path, { method }),
    {},
  );
for (const path of ['/debug', '/debug/']) {
  const page = await req(path);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Debug workbench<\/h1>/);
  const script = html.match(/<script type="module"[^>]+src="([^"]+)"/)?.[1];
  assert(script);
  assert.equal((await req(script)).status, 200);
}
const previews = (await readdir('public/models/previews')).filter((name) =>
  name.endsWith('.webp'),
);
assert(previews.length > 0);
const models = new Set(fleet.map(({ key }) => key + '.webp'));
for (const preview of previews) {
  assert(models.has(preview), `No aircraft library entry for ${preview}`);
  const file = await readFile('dist/client/models/previews/' + preview);
  assert.equal(file.toString('ascii', 8, 12), 'WEBP', preview);
}
for (const [name, length] of [
  ['singapore-a350', 66.8],
  ['united-b787', 62.8],
  ['united-b737', 39.4],
  ['jetblue-a320', 37.6],
] as const) {
  const original = name === 'united-b787';
  const raw = await readFile('dist/client/models/equipment/' + name + '.glb');
  assert.equal(raw.toString('ascii', 0, 4), 'glTF');
  assert(raw.length < (original ? 670000 : 410000));
  const j = JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)));
  if (original) {
    assert(
      j.images.some((i) => i.mimeType === 'image/png'),
      'Conformal transparent wordmark atlas',
    );
    assert(
      j.materials.some(
        (m) =>
          m.alphaMode === 'BLEND' && m.name === 'Conformal United wordmark',
      ),
    );
    const gear = j.nodes.find((n) => n.name === 'landing-gear');
    assert(gear?.children.length >= 3, 'Independent hideable 787 gear group');
    const a = j.accessors.find(
      (a) =>
        a.type === 'VEC3' && a.count > 2000 && a.max?.[0] - a.min?.[0] > 62,
    );
    assert(
      a && Math.abs(a.max[0] - a.min[0] - 62.81) < 0.02,
      'Original 787-9 hull spans full published length',
    );
    const pos = new Set<number>(
      j.meshes.flatMap((m) => m.primitives.map((p) => p.attributes.POSITION)),
    );
    assert(
      [...pos].reduce((s, k) => s + j.accessors[k].count, 0) > 8500,
      'Aircraft keeps the detailed mesh, not the former donor',
    );
  } else assert(j.images.some((i) => i.mimeType === 'image/jpeg'));
  assert(
    j.accessors.some(
      (a) =>
        a.type === 'VEC3' &&
        a.max?.[0] - a.min?.[0] > length / 2 &&
        a.count > 25,
    ),
  );
  assert.equal(
    (await req('/models/equipment/' + name + '.glb')).status,
    404,
    'fleet binaries stay outside the Worker',
  );
}
for (const { url, width, height, sha256 } of SFO_ORTHO) {
  const r = await req(url),
    b = Buffer.from(await r.arrayBuffer());
  assert.equal(r.headers.get('Content-Type'), 'image/webp');
  assert.equal(b.toString('ascii', 8, 12), 'WEBP');
  assert(width >= 1800 && height >= 2600);
  assert.equal(createHash('sha256').update(b).digest('hex'), sha256);
}
for (const {
  url,
  bytes,
  sha256,
  metersPerTexel,
  embeddedAlpha,
} of SFO_DETAIL) {
  const r = await req(url),
    b = Buffer.from(await r.arrayBuffer());
  assert.equal(r.headers.get('Content-Type'), 'image/webp');
  assert.equal(b.toString('ascii', 8, 12), 'WEBP');
  assert.equal(b.length, bytes);
  assert.equal(createHash('sha256').update(b).digest('hex'), sha256);
  assert(embeddedAlpha && metersPerTexel < 1);
}
for (const { start, end } of Object.values(SFO_RUNWAYS)) {
  assert(
    Math.abs(elevationAt(...start)) < 1 && Math.abs(elevationAt(...end)) < 1,
  );
}
assert.match(
  await (await req('/vendor/three-LICENSE.txt')).text(),
  /MIT License/,
);
assert(
  (await (await req('/graphics-credits.html')).text()).includes('CC BY 4.0'),
);
console.log(
  'PASS: textured aircraft GLBs, georeferenced SFO tiles, flat playable runway elevations, license and credits.',
);

const { SFO_ROOF, roofUv, renderTerminals } =
  await import('../../airports/sfo/scenery/world.ts');
assert.deepEqual(roofUv(SFO_ROOF.xMin, SFO_ROOF.zMax), [0, 0]);
assert.deepEqual(roofUv(SFO_ROOF.xMax, SFO_ROOF.zMin), [1, 1]);
for (const { footprint } of renderTerminals)
  for (const p of footprint) {
    assert(
      roofUv(...p).every((v) => v >= 0 && v <= 1),
      'Roof vertex outside NAIP atlas',
    );
  }
const atlas = await req(SFO_ROOF.url);
assert.equal(atlas.headers.get('Content-Type'), 'image/webp');
assert.equal(
  Buffer.from(await atlas.arrayBuffer()).toString('ascii', 8, 12),
  'WEBP',
);

assert.deepEqual(
  renderTerminals.map((b) => b.sourceId).filter(Boolean),
  [713, 714, 726, 818, 963, 964, 965],
);
assert(renderTerminals.find((b) => b.sourceId === 818).footprint.length > 70);
const inside = (x, z, ring) =>
  ring.reduce((hit, [a, b], i) => {
    const [c, d] = ring[(i + 1) % ring.length];
    return b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a
      ? !hit
      : hit;
  }, false);
const onRunway = (x, z) =>
  Object.entries(SFO_RUNWAYS).find(
    ([
      ,
      {
        start: [a, b],
        end: [c, d],
      },
    ]) => {
      const length = Math.hypot(c - a, d - b),
        u = (c - a) / length,
        v = (d - b) / length;
      const along = (x - a) * u + (z - b) * v,
        across = (z - b) * u - (x - a) * v;
      // Allow for the join between the FAA polygon and the simulated runway rectangle.
      return along >= 0 && along <= length && Math.abs(across) <= 34;
    },
  )?.[0];
const taxiPaths = sfoTaxiPaths();
for (const entry of ['C', 'F2']) {
  const runway = lane('28L');
  const path = [
    ...geometry.departureQueue('28L', entry),
    ...geometry
      .lineEntry(runway, undefined, entry)
      .map((p) => geometry.localToWorld(runway, p)),
  ];
  assert.ok(
    taxiPaths.some(
      (candidate) =>
        candidate.length === path.length &&
        candidate.every(([x, z], i) => x === path[i][0] && z === path[i][1]),
    ),
    'Missing 28L entry via ' + entry,
  );
}
const domestic = groundDeparture('jetblue-stand', '28L');
assert.equal(domestic.entry, 'C');
assert.deepEqual(
  domestic.crossings.map(({ runway }) => runway),
  ['01L', '01R'],
);
const united = groundDepartureOptions('united-stand', '28L');
assert.deepEqual(
  united.find((path) => path.label === 'Y A L F F2')?.crossings,
  [],
);
assert.deepEqual(
  united
    .find((path) => path.label === 'Y A G L F F2')
    ?.crossings.map((c) => c.runway),
  ['01L', '01R'],
);
assert.deepEqual(
  groundDeparture(undefined, '28R').crossings.map(({ runway }) => runway),
  ['28L'],
);
const groundPaths = sfoGroundPaths();
for (const { taxi, crossings } of groundPaths)
  for (const { runway, from, to } of crossings) {
    const frame = lane(runway);
    const [, near] = worldToLocal(frame, taxi[from]);
    const [, far] = worldToLocal(frame, taxi[to]);
    assert(near * far < 0, `Crossing of ${runway} must connect opposite sides`);
    assert(Math.min(Math.abs(near), Math.abs(far)) >= sfo.layout.clear);
  }
const surfacePaths = [
  ...taxiPaths.map((path) => ({ path, crossings: [], kind: 'tower' })),
  ...groundPaths.flatMap(({ pushback, taxi, crossings }) => [
    { path: pushback, crossings: [], kind: 'pushback' },
    { path: taxi, crossings, kind: 'ground' },
  ]),
];
// Many stand-to-entry routes share the same stretches of pavement. Only
// reuse a check when the segment has the same crossing permissions.
const checkedSegments = new Set<string>();
for (const { path, kind, crossings } of surfacePaths)
  for (let i = 1; i < path.length; i++) {
    const [a, b] = path[i - 1],
      [c, d] = path[i],
      n = Math.ceil(Math.hypot(c - a, d - b));
    const allowed = crossings
      .filter(({ from, to }) => i > from && i <= to)
      .map(({ runway }) => sfo.directions[runway].pavement);
    const key = JSON.stringify([kind, a, b, c, d, allowed]);
    if (checkedSegments.has(key)) continue;
    checkedSegments.add(key);
    for (let j = 0; j <= n; j++) {
      const x = a + ((c - a) * j) / n,
        z = b + ((d - b) * j) / n;
      const runway = onRunway(x, z);
      if (kind !== 'tower' && runway)
        assert(
          allowed.includes(runway),
          `Gate route has an unmarked runway crossing at ${x}, ${z}`,
        );
      // The FAA surface polygons end at the apron taxi lanes. The stand
      // portions of the pushbacks use the pavement shown in the ortho.
      if (kind !== 'pushback')
        assert(
          runway ||
            SFO_TAXI_PAVEMENT.some(
              ([outline, ...holes]) =>
                inside(x, z, outline) && !holes.some((r) => inside(x, z, r)),
            ),
          `Taxi centerline is off pavement at ${x}, ${z}`,
        );
      assert(
        !renderTerminals.some(
          (t) =>
            inside(x, z, t.footprint) && !t.holes?.some((r) => inside(x, z, r)),
        ),
        'Taxi centerline intersects terminal',
      );
    }
  }
