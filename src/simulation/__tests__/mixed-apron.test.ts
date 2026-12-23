import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleDefinition } from '../../certification/fixtures/lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { SURFACE_SPACING } from '../movement/aircraft-dynamics.ts';
import { createTower } from '../tower.ts';

const [arrival, departure] = sampleDefinition.traffic;
const tower = createTower(
  defineScenario({
    ...sampleDefinition,
    duration: 420,
    airport: {
      ...sampleDefinition.airport,
      directions: {
        '09': {
          pavement: '09',
          routes: {
            entry: {
              queue: [[2910, 90]],
              feed: [[2910, 60]],
              line: [[2872, 0]],
            },
            exits: {
              A: {
                exit: [
                  [1350, 0],
                  [1345, 20],
                  [1345, 330],
                ],
                ground: [[1100, 330]],
              },
            },
          },
        },
      },
      ground: {
        turns: {},
        stands: {},
        staging: { '09': { start: 'apron', entries: ['apron'] } },
        segments: {
          apron: [
            [1750, -210],
            [1750, -390],
            [1730, -440],
            [1680, -460],
            [130, -460],
            [90, -410],
            [90, -10],
          ],
        },
      },
    },
    traffic: [arrival, { ...departure, due: 300 }],
  }),
);
const dt = 0.05;

test('an arrival and a departure clear perpendicular apron paths in either plane order', () => {
  const initial = tower.fresh();
  const taxiing = initial.planes[arrival.id];
  assert(tower.command(initial, taxiing.id, 'land').text);
  while (taxiing.phase !== 'vacated' && initial.t < 180 && !initial.finished)
    tower.step(initial, dt);
  assert.equal(taxiing.phase, 'vacated');
  assert(tower.command(initial, taxiing.id, 'handoffGround').text);
  while (taxiing.z > -250 && initial.t < 200 && !initial.finished)
    tower.step(initial, dt);
  assert.equal(taxiing.z, -250);

  // Admit the departure as the arrival turns onto the intersecting apron path.
  initial.queue = [[departure.id, departure.rwy, initial.t]];
  tower.step(initial, dt);
  assert.equal(initial.planes[arrival.id].phase, 'taxi');
  assert.equal(initial.planes[departure.id].phase, 'taxiIn');
  const deadline = initial.t + 240;

  const finished = [false, true].map((reverse) => {
    const shift = structuredClone(initial);
    if (reverse)
      shift.planes = Object.fromEntries(
        Object.entries(shift.planes).toReversed(),
      );
    const inbound = shift.planes[arrival.id];
    const outbound = shift.planes[departure.id];
    let closest = Infinity;
    while (shift.t < deadline && !shift.finished) {
      tower.step(shift, dt);
      closest = Math.min(
        closest,
        Math.hypot(inbound.x - outbound.x, inbound.z - outbound.z),
      );
      if (inbound.phase === 'parked' && outbound.phase === 'holding') break;
    }
    assert.equal(shift.conflicts, 0);
    assert.deepEqual([inbound.phase, outbound.phase], ['parked', 'holding']);
    assert(
      closest >= SURFACE_SPACING - 0.1,
      `Closest apron spacing was ${closest} m`,
    );
    return shift;
  });
  assert.deepEqual(finished[0], finished[1]);
});
