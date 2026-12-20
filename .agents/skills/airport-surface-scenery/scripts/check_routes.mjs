import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { openGeometry } from '../../../../scripts/geometry.mjs';

const polygonTypes = ['Polygon', 'MultiPolygon'];
const usage = `Usage: node .agents/skills/airport-surface-scenery/scripts/check_routes.mjs <pavement> <routes> [--runways <path>] [--tolerance <metres>]

Use GeoJSON FeatureCollections in the same projected metre-based [x, z] frame.
Pavement and runways are Polygons or MultiPolygons. Each runway needs a unique
string properties.id. Routes are LineStrings with an optional properties.id
and properties.allowed_runways string list. Split paths at clearance boundaries
to specify narrower permissions. A pass checks centerline coverage and runway
IDs. Check swept clearance, heading, operational permissions, and imagery separately.`;

async function loadFeatures(geometry, path, types) {
  const collection = JSON.parse(await readFile(path, 'utf8'));
  if (
    collection.type !== 'FeatureCollection' ||
    !Array.isArray(collection.features) ||
    !collection.features.length
  ) {
    throw new Error(`${path}: expected a nonempty FeatureCollection`);
  }
  return collection.features.map((feature, index) => {
    const shape =
      types.includes(feature.geometry?.type) && geometry.read(feature.geometry);
    if (
      !shape ||
      geometry.geos.GEOSisEmpty(shape) !== 0 ||
      geometry.geos.GEOSisValid(shape) !== 1
    ) {
      throw new Error(
        `${path}: invalid geometry for feature ${index + 1}, expected ${types.join(' or ')}`,
      );
    }
    return { properties: feature.properties ?? {}, shape };
  });
}

async function checkRoutes(pavementPath, routesPath, runwayPath, tolerance) {
  const geometry = await openGeometry();
  const { geos, own } = geometry;
  try {
    const pavement = geometry.union(
      (await loadFeatures(geometry, pavementPath, polygonTypes)).map(
        ({ shape }) => shape,
      ),
    );
    const runwayFeatures = runwayPath
      ? await loadFeatures(geometry, runwayPath, polygonTypes)
      : [];
    const runways = new Map();
    for (const {
      properties: { id },
      shape,
    } of runwayFeatures) {
      if (typeof id !== 'string' || !id || runways.has(id)) {
        throw new Error(
          `${runwayPath}: each runway needs a unique string properties.id`,
        );
      }
      runways.set(id, shape);
    }

    const routes = await loadFeatures(geometry, routesPath, ['LineString']);
    const runwayIds = [...runways.keys()].sort();
    const envelopes = new Map();
    let failures = 0;
    for (const [index, { properties, shape }] of routes.entries()) {
      const name = properties.id ?? index + 1;
      const allowed = Object.hasOwn(properties, 'allowed_runways')
        ? properties.allowed_runways
        : [];
      if (
        !Array.isArray(allowed) ||
        allowed.some((id) => typeof id !== 'string')
      ) {
        throw new Error(
          `route ${name}: allowed_runways must be a list of strings`,
        );
      }
      const unknown = [
        ...new Set(allowed.filter((id) => !runways.has(id))),
      ].sort();
      if (unknown.length)
        throw new Error(`route ${name}: unknown runways ${unknown.join(', ')}`);
      const permissions = new Set(allowed);
      const allowedIds = [...permissions].sort();
      const key = JSON.stringify(allowedIds);
      if (!envelopes.has(key)) {
        const permitted = geometry.union([
          pavement,
          ...allowedIds.map((id) => runways.get(id)),
        ]);
        envelopes.set(
          key,
          tolerance
            ? own(geos.GEOSBuffer(permitted, tolerance, 16))
            : permitted,
        );
      }

      const envelope = envelopes.get(key);
      const issues = [];
      if (geos.GEOSCovers(envelope, shape) !== 1) {
        const outside = own(geos.GEOSDifference(shape, envelope));
        const [x, z] = geometry.interiorPoint(outside);
        issues.push(
          `${geometry.length(outside).toFixed(2)} m outside pavement near (${x.toFixed(2)}, ${z.toFixed(2)})`,
        );
      }
      for (const id of runwayIds) {
        if (
          !permissions.has(id) &&
          geometry.interiorIntersects(shape, runways.get(id))
        ) {
          issues.push(`enters runway ${id} without a route permission`);
        }
      }
      if (issues.length) {
        failures++;
        for (const issue of issues) console.log(`FAIL ${name}: ${issue}`);
      }
    }
    console.log(
      `${routes.length - failures}/${routes.length} paths checked successfully`,
    );
    return Number(failures > 0);
  } finally {
    geometry.close();
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      runways: { type: 'string' },
      tolerance: { type: 'string', default: '0' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) console.log(usage);
  else {
    const tolerance = Number(values.tolerance);
    if (positionals.length !== 2)
      throw new Error('Expected pavement and routes GeoJSON paths');
    if (
      !values.tolerance.trim() ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    ) {
      throw new Error('tolerance must be a finite, nonnegative number');
    }
    process.exitCode = await checkRoutes(
      ...positionals,
      values.runways,
      tolerance,
    );
  }
} catch (error) {
  console.error(`${error.message}\n\n${usage}`);
  process.exitCode = 2;
}
