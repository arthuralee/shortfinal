import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import { practice } from '../../../airports/sfo/scenarios/practice.scenario.ts';
import { controllerIntentTransmission } from '../../../radio/controller-transmission.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { parseGround } from '../../ground-radio.ts';
import { SURFACE_SPACING } from '../../movement/aircraft-dynamics.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';
import type { Point } from '../../types.ts';

const geometry = createAirportGeometry(practice.airport);
const westFlow = ['01L', '01R', '28L', '28R'];
const southeastFlow = ['19L', '19R', '10L', '10R'];
const id = 'UNITED 2409';

// Both 19s are arrival-only. Exercise all six departure directions at every stand.
for (const rwy of [...westFlow, '10L', '10R']) {
  test(
    'SFO spoken routes taxi through each crossing and line up at their ' +
      rwy +
      ' entry',
    () => {
      const lane = geometry.lane(rwy);
      const replayed = new Set<string | undefined>();
      for (const stand of Object.keys(practice.airport.ground!.stands)) {
        const mission = defineScenario({
          ...practice,
          active: westFlow.includes(rwy) ? westFlow : southeastFlow,
          duration: 2000,
          traffic: [
            {
              id,
              rwy,
              departureStand: stand,
              due: 0,
              type: 'B739',
              color: '#fff',
            },
          ],
        });
        const tower = createTower(mission);
        for (const {
          label,
          entry,
          isDefaultEntry,
          taxi,
          crossings,
        } of geometry.groundDepartureOptions(stand, rwy)) {
          const name = stand + ' to ' + rwy + ' via ' + label;
          const shift = tower.fresh('combined');
          tower.activate(shift);
          const p = shift.planes[id];
          assert.deepEqual(tower.previewTaxi(id, label), {
            entry,
            isDefaultEntry,
            taxi,
            crossings: crossings.map(({ runway }) => runway),
          });
          function waitForRequest(request: string) {
            while (!p.groundRequest && !shift.finished) tower.step(shift, 0.5);
            assert.equal(p.groundRequest, request, name);
          }
          function at([x, z]: Point) {
            assert.ok(
              Math.hypot(p.x - x, p.z - z) < 0.1,
              name + ' stopped at ' + [p.x, p.z] + ' instead of ' + [x, z],
            );
          }
          waitForRequest('taxi');
          const call = controllerIntentTransmission(
            p,
            { action: 'taxi', destination: label },
            mission,
          );
          assert.ok(call, name);
          const parsed = parseGround(
            call.text,
            shift.planes,
            mission,
            tower.actionOptions,
          );
          assert.deepEqual(
            parsed,
            { id, action: 'taxi', destination: label },
            call.text,
          );
          assert.ok(
            tower.execute(shift, id, {
              action: 'taxi',
              destination: parsed.destination,
            }).text,
            name,
          );
          assert.equal(shift.events.at(-1)?.destination, label, name);
          assert.equal(p.departureEntry, entry, name);
          const expected = taxi.map((pt) => geometry.worldToLocal(lane, pt));
          let next = 1;
          for (const { from, to, runway } of crossings) {
            assert.deepEqual(
              p.motion.route,
              expected.slice(next, from + 1),
              name,
            );
            waitForRequest('crossing');
            assert.equal(p.holdShortRunway, runway, name);
            at(taxi[from]);
            tower.step(shift, 2);
            at(taxi[from]);
            assert.ok(
              tower.execute(shift, id, { action: 'contactTower' }).text,
              name,
            );
            assert.ok(
              tower.execute(shift, id, {
                actions: [
                  { action: 'cross', runway },
                  { action: 'handoffGround' },
                ],
              }).text,
              name,
            );
            assert.deepEqual(
              p.motion.route,
              expected.slice(from + 1, to + 1),
              name,
            );
            while (p.phase === 'crossing' && !shift.finished)
              tower.step(shift, 0.5);
            assert.equal(p.controller, 'ground', name);
            next = to + 1;
          }
          assert.deepEqual(p.motion.route, expected.slice(next), name);
          waitForRequest('tower');
          at(taxi.at(-1)!);
          assert.equal(p.departureEntry, entry, name);
          assert(!tower.occupied(shift, rwy), name);
          assert(tower.command(shift, id, 'contactTower').text, name);
          assert(tower.command(shift, id, 'lineup').text, name);
          const line = geometry.departureEntry(rwy, entry)!.line;
          assert.deepEqual(p.motion.route, line, name);
          while (p.phase !== 'lined' && !shift.finished) tower.step(shift, 0.5);
          assert.equal<string>(p.phase, 'lined', name);
          at(geometry.localToWorld(lane, line.at(-1)!));
          assert(tower.occupied(shift, rwy), name);
          assert(tower.command(shift, id, 'takeoff').text, name);
          while (p.phase !== 'airborne' && !shift.finished)
            tower.step(shift, 0.5);
          assert.equal(p.phase, 'airborne', name);
          assert.equal(p.motion.z, 0, name);
          assert(p.motion.x < line.at(-1)![0], name);
          assert.equal(shift.conflicts, 0, name);
          if (!replayed.has(entry)) {
            replayed.add(entry);
            assert.deepEqual(replayShift(tower, shift.recording), shift);
          }
        }
      }
    },
  );
}

for (const first of ['28L', '28R']) {
  test(`Charlie queues the runway ${first} departure ahead of the other aircraft`, () => {
    const other = 'UNITED 2410';
    const mission = defineScenario({
      ...practice,
      active: westFlow,
      duration: 800,
      traffic: [
        {
          id,
          rwy: '28L',
          departureStand: 'concourse-c',
          due: 0,
          type: 'B739',
          color: '#fff',
        },
        {
          id: other,
          rwy: '28R',
          due: first === '28R' ? 0 : 380,
          type: 'B739',
          color: '#fff',
        },
      ],
    });
    const tower = createTower(mission);
    for (const reverse of [false, true]) {
      const shift = tower.fresh();
      tower.activate(shift);
      let gap = Infinity;
      function advanceUntil(done: () => boolean) {
        while (!done() && !shift.finished) {
          tower.step(shift, 0.1);
          const a = shift.planes[id];
          const b = shift.planes[other];
          if (a && b)
            gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
        }
        assert(done());
      }
      advanceUntil(() => shift.t >= 500);
      const left = shift.planes[id];
      const right = shift.planes[other];
      const [leader, follower] =
        first === '28L' ? [left, right] : [right, left];
      if (reverse)
        shift.planes = Object.fromEntries(
          Object.entries(shift.planes).toReversed(),
        );
      const [x, z] = geometry.departureQueue('28L', 'C').at(-1)!;
      assert.ok(Math.hypot(leader.x - x, leader.z - z) < 0.1);
      assert.equal(follower.phase, 'taxiIn');
      assert.equal(follower.groundSpeed, 0);
      assert.equal(left.departureEntry, 'C');
      assert.equal(right.departureEntry, undefined);
      assert(!tower.occupied(shift, '28L'));

      function cross() {
        assert.equal(right.phase, 'holdingCross');
        assert.equal(right.crossingRequest, '28L');
        assert(tower.command(shift, other, 'cross', '28L').text);
        assert(tower.occupied(shift, '28L'));
        advanceUntil(
          () => right.phase === 'holding' && left.phase !== 'taxiIn',
        );
        assert(!tower.occupied(shift, '28L'));
      }
      if (first === '28R') cross();
      assert.equal(left.phase, 'holding');
      assert(tower.command(shift, id, 'takeoff').text);
      advanceUntil(() => left.phase === 'airborne');
      if (first === '28L') cross();
      assert(tower.command(shift, other, 'takeoff').text);
      advanceUntil(() => right.phase === 'airborne');
      assert(gap >= SURFACE_SPACING - 0.1, String(gap));
      assert.equal(shift.conflicts, 0);
      assert.deepEqual(replayShift(tower, shift.recording), shift);
    }
  });
}
