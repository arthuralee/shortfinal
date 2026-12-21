import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../../session/registry.ts';
import { createAirportGeometry } from '../../airports/geometry.ts';
import { departurePaths } from '../ground/departure-paths.ts';

test('a full day shares identical routes and lazily projects paths into their assigned runway frames', () => {
  const { mission } = session('sfoSchedule@0+1440');
  const flights = [...mission.groundRoutes.keys()];
  const routes = new Set(mission.groundRoutes.values());
  assert(routes.size < flights.length);
  const path = mission.groundRoutes.get(flights[0]);
  const first = mission.assignments.get(flights[0]);
  const other = mission.active.find((runway) => runway !== first);
  const assignments = new Map([
    ['a', first],
    ['b', first],
    ['c', other],
  ]);
  const groundRoutes = new Map([...assignments.keys()].map((id) => [id, path]));
  const geometry = createAirportGeometry(mission.airport);
  let projected = 0,
    unprojected = 0;
  const plans = departurePaths(
    { ...mission, assignments, groundRoutes },
    {
      ...geometry,
      worldToLocal(...args) {
        projected++;
        return geometry.worldToLocal(...args);
      },
      localToWorld(...args) {
        unprojected++;
        return geometry.localToWorld(...args);
      },
    },
  );
  assert(plans.has('a'));
  assert.equal(projected, 0);
  const a = plans.get('a');
  assert(projected > 0);
  assert.equal(plans.get('b'), a);
  assert.notDeepEqual(plans.get('c').parkedAt, a.parkedAt);
  assert.equal(unprojected, 0);
  const initial = a.firstTaxiPath;
  assert(unprojected > 0);
  assert.equal(plans.get('b').firstTaxiPath, initial);
});
