import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAirportGeometry } from '../../../airports/geometry.ts';
import { practice } from '../../../airports/sfo/scenarios/practice.scenario.ts';
import { practiceFlights } from '../../../airports/sfo/scenarios/practice-traffic.ts';
import { controllerIntentTransmission } from '../../../radio/controller-transmission.ts';
import { defineScenario } from '../../../scenarios/scenario.ts';
import { parseGround } from '../../ground-radio.ts';
import { replayShift } from '../../replay/recording.ts';
import { createTower } from '../../tower.ts';
import type { Point } from '../../types.ts';

const geometry = createAirportGeometry(practice.airport);
const active = Object.keys(practice.airport.directions);
const network = practice.airport.ground!;

for (const rwy of Object.keys(network.arrivals!)) {
  for (const exit of geometry.arrivalExits(rwy)) {
    test(
      'SFO spoken arrival routes from ' +
        rwy +
        ' via ' +
        exit.name +
        ' reach every assigned stand',
      () => {
        const lane = geometry.lane(rwy);
        const toWorld = (point: Point) => geometry.localToWorld(lane, point);
        const toLocal = (point: Point) => geometry.worldToLocal(lane, point);
        const name = exit.name!;
        for (const [arrivalStand, stand] of Object.entries(network.stands)) {
          const mission = defineScenario({
            ...practice,
            active,
            duration: 1500,
            traffic: [{ ...practiceFlights[0], rwy, arrivalStand }],
          });
          const tower = createTower(mission);
          const initial = tower.fresh('combined');
          tower.activate(initial);
          const [arrival] = Object.values(initial.planes);
          const { id } = arrival;
          assert.ok(
            tower.execute(initial, id, { action: 'land', runway: rwy }).text,
          );
          while (arrival.phase !== 'rolling' && !initial.finished)
            tower.step(initial, 0.5);
          assert.ok(
            tower.execute(initial, id, {
              actions: [
                { action: 'exit', exit: name },
                ...exit.crossings.map(({ runway }) => ({
                  action: 'cross' as const,
                  runway,
                })),
                { action: 'handoffGround' },
              ],
            }).text,
          );
          while (!arrival.groundRequest && !initial.finished)
            tower.step(initial, 0.5);
          assert.equal(arrival.groundRequest, 'taxi');
          assert.equal(arrival.exitName, name);
          const routes = geometry.groundArrivalOptions(rwy, name, arrivalStand);
          assert.deepEqual(tower.actionOptions(arrival), [
            { action: 'taxi' },
            ...routes.map(({ label }) => ({
              action: 'taxi',
              destination: label,
            })),
          ]);
          const before = structuredClone(arrival);
          assert.equal(tower.previewTaxi(id, 'Z9', arrival), undefined);
          assert.ok(
            tower.execute(initial, id, { action: 'taxi', destination: 'Z9' })
              .error,
          );
          assert.deepEqual(arrival, before);
          for (const { taxi, label, parking } of routes) {
            const s = structuredClone(initial);
            const p = s.planes[id];
            const context = arrivalStand + ' via ' + label;
            const expected = [...p.motion.route, ...exit.ground];
            const preview = tower.previewTaxi(id, label, p)!;
            assert.deepEqual(
              preview,
              {
                taxi: [[p.x, p.z], ...expected.map(toWorld), ...taxi.slice(1)],
                crossings: [],
              },
              context,
            );
            preview.taxi.at(-1)![0]++;
            assert.deepEqual(p, before);
            const intent = { action: 'taxi' as const, destination: label };
            const call = controllerIntentTransmission(p, intent, mission);
            assert.ok(call, context);
            const parsed = parseGround(
              call.text,
              s.planes,
              mission,
              tower.actionOptions,
            );
            assert.deepEqual(parsed, { id, ...intent }, call.text);
            const tick = s.t;
            const result = tower.execute(s, id, {
              action: 'taxi',
              destination: parsed.destination,
            });
            assert.ok(result.text, result.error ?? context);
            assert.equal(s.t, tick);
            assert.equal(s.events.at(-1)?.destination, label);
            assert.equal(p.taxiRoute, label);
            assert.deepEqual(
              p.motion.route,
              [...expected, ...taxi.slice(1).map(toLocal)],
              context,
            );
            function at([x, z]: Point) {
              assert.ok(
                Math.hypot(p.x - x, p.z - z) < 0.1,
                context + ' stopped at ' + [p.x, p.z] + ' instead of ' + [x, z],
              );
            }
            while (p.controller !== 'ramp' && !s.finished) tower.step(s, 0.5);
            assert.equal(p.controller, 'ramp', context);
            at(taxi.at(-parking - 1)!);
            while (p.phase !== 'parked' && !s.finished) tower.step(s, 0.5);
            assert.equal(p.phase, 'parked', context);
            at(network.segments[stand.pushback][0]);
            assert.equal(s.moved, 1);
            if (
              arrivalStand === practiceFlights[0].arrivalStand &&
              label === routes.at(-1)?.label
            )
              assert.deepEqual(replayShift(tower, s.recording), s);
          }
        }
      },
    );
  }
}

test('an earlier crossing of 28L does not limit the connectors available on the ramp side', () => {
  const tower = createTower(practice);
  const shift = tower.fresh('combined');
  const p = shift.planes[practiceFlights[0].id];
  const aircraft = {
    ...p,
    phase: 'taxi' as const,
    controller: 'ground' as const,
    groundRequest: 'taxi' as const,
    exitName: 'T',
  };
  const parse = (via: string) =>
    parseGround(
      'Singapore thirty two, taxi to the ramp via ' + via,
      { [p.id]: aircraft },
      practice,
      tower.actionOptions,
    );
  assert.deepEqual(parse('Bravo Delta Yankee Mike four'), {
    id: p.id,
    action: 'taxi',
    destination: 'B D A Y A M1 M4',
  });
  assert.match(parse('Bravo Yankee Mike four').error!, /ambiguous/);
  aircraft.exitName = 'D';
  assert.match(parse('Bravo Delta Yankee Mike four').error!, /unavailable/);
});
