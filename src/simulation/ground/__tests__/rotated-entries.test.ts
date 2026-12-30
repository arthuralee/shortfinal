import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scenario,
  valleyDepartureEntries,
  valleyFlights,
} from '../../../certification/fixtures/valley.ts';
import { createShiftHost } from '../../../session/shift-host.ts';
import { createTower } from '../../tower.ts';
import { replayShift } from '../../replay/recording.ts';
import type { Point } from '../../types.ts';

// Ground segments are in world coordinates. Entry traces stay in the runway frame.
const rotate = ([x, z]: Point): Point => [
  (3 * x - 4 * z) / 5 - 550,
  (4 * x + 3 * z) / 5 - 770,
];

function diagonalField() {
  const field = valleyDepartureEntries();
  field.directions = {
    '32': field.directions['27'],
    '14': field.directions['09'],
  };
  const primary = field.pavements.primary;
  field.pavements = { primary };
  primary.start = rotate(primary.start);
  primary.end = rotate(primary.end);
  const routes = field.directions['32'].routes!;
  routes.alternateEntries = { K4: routes.alternateEntries!.N2 };
  const ground = field.ground!;
  ground.departureEntries = { '32': { inner: 'K4' } };
  ground.stands.north.departures = { '32': ['inner', 'end'] };
  for (const [name, points] of Object.entries(ground.segments))
    ground.segments[name] = points.map(rotate);
  return scenario(
    field,
    [{ ...valleyFlights[1], rwy: '32', due: 0, departureStand: 'north' }],
    ['32'],
  );
}

for (const [entry, spoken, hold, line] of [
  ['K4', 'Kilo four', 1260, 1230],
  ['Z', 'Zulu', 1460, 1430],
] as const) {
  test(
    'rotated departure holds and lines up at the selected ' +
      entry +
      ' entry by voice and menu',
    () => {
      const tower = createTower(diagonalField());
      const { id } = valleyFlights[1];
      function run(voice: boolean) {
        const host = createShiftHost(tower, 'combined', undefined, 11);
        const ground = host.connect('ground', 'test');
        const local = host.connect('tower', 'test');
        host.start();
        const s = host.view;
        const p = s.planes[id];
        function waitFor(done: () => boolean) {
          while (!done() && !s.finished && s.t < 240) host.advance(0.5);
          assert.ok(done(), JSON.stringify([p.phase, p.groundRequest, s.t]));
        }
        waitFor(() => p.groundRequest === 'taxi');
        for (const transcript of [
          'United fifty five runway one four taxi via Bravo Kilo four',
          'United fifty five runway three two taxi via Bravo November two',
        ]) {
          const refused = ground.send({ transcript });
          assert.ok(refused.error || refused.resolveInstruction);
          assert.equal(host.playerCommands, 0);
        }
        const result = ground.send(
          voice
            ? {
                transcript:
                  'United fifty five runway three two taxi via Bravo ' + spoken,
              }
            : { id, intent: { action: 'taxi', destination: 'B ' + entry } },
        );
        assert.ok(result.sequence, result.error);
        waitFor(() => p.groundRequest === 'tower');
        assert.equal(p.departureEntry, entry);
        function at(x: number, z: number) {
          const [a, b] = rotate([x, z]);
          assert(Math.hypot(p.x - a, p.z - b) < 0.1);
        }
        at(hold, 100);
        assert.ok(
          ground.send({ id, intent: { action: 'contactTower' } }).sequence,
        );
        waitFor(() => p.controller === 'tower');
        const lineup = local.send(
          voice
            ? {
                transcript:
                  'United fifty five runway three two line up and wait',
              }
            : { id, intent: { action: 'lineup' } },
        );
        assert.ok(lineup.sequence, lineup.error);
        waitFor(() => p.phase === 'lined');
        at(line, 0);
        assert.deepEqual(replayShift(tower, s.recording).planes, s.planes);
        return p;
      }
      assert.deepEqual(run(true), run(false));
    },
  );
}
