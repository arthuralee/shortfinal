import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import { practice } from '../../../airports/sfo/scenarios/practice.scenario.ts';
import { controllerIntentTransmission } from '../../../radio/controller-transmission.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { parseGround } from '../../ground-radio.ts';
import { createTower } from '../../tower.ts';
import type { Point } from '../../types.ts';

const geometry = createAirportGeometry(practice.airport);
const active = Object.keys(practice.airport.directions);
const id = 'UNITED 2409';

for (const rwy of active) {
  test(
    'SFO spoken routes taxi to each crossing and the final ' + rwy + ' hold',
    () => {
      const lane = geometry.lane(rwy);
      for (const stand of Object.keys(practice.airport.ground!.stands)) {
        const mission = defineScenario({
          ...practice,
          active,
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
          taxi,
          crossings,
        } of geometry.groundDepartureOptions(stand, rwy)) {
          const name = stand + ' to ' + rwy + ' via ' + label;
          const shift = tower.fresh('combined');
          tower.activate(shift);
          const p = shift.planes[id];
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
        }
      }
    },
  );
}
