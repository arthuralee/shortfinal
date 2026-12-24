import assert from 'node:assert/strict';
import { test } from 'node:test';
import { session } from '../../session/registry.ts';
import { createShiftHost } from '../../session/shift-host.ts';
import type { CommandIntent, Point } from '../../simulation/types.ts';
import { taxiSuggestions } from '../taxi-suggestions.ts';

const taxi = (destination?: string): CommandIntent =>
  destination ? { action: 'taxi', destination } : { action: 'taxi' };

test('arrival suggestions keep the plain ramp instruction and rank two distinct alternatives', () => {
  const { mission } = session('sfoPacific');
  const main: Point[] = [
    [0, 0],
    [1000, 0],
  ];
  const route = (z: number): Point[] => [
    [0, 0],
    [300, z],
    [700, z],
    [1000, 0],
  ];
  const paths = new Map([
    [undefined, main],
    ['A', main],
    ['B', route(-100)],
    ['C', route(110)],
    ['D', route(-220)],
  ]);
  const options = [...paths.keys()].map(taxi);
  const previewed: (string | undefined)[] = [];
  const host = {
    mission,
    previewTaxi(_id: string, destination?: string) {
      previewed.push(destination);
      return { taxi: paths.get(destination)!, crossings: [] };
    },
    taxiTraffic: (): Point[][] => [],
  };
  assert.deepEqual(taxiSuggestions(options, 'arrival', host).intents, [
    taxi(),
    taxi('B'),
    taxi('C'),
  ]);

  assert.deepEqual(
    taxiSuggestions([{ action: 'holdTaxi' }, ...options], 'arrival', host)
      .intents,
    [{ action: 'holdTaxi' }, taxi(), taxi('B'), taxi('C')],
  );

  previewed.length = 0;
  const suggestions = taxiSuggestions(options, 'arrival', {
    ...host,
    taxiTraffic: () => [[[500, -100]]],
  });
  assert.deepEqual(suggestions.intents, [taxi(), taxi('C'), taxi('D')]);
  assert.deepEqual(suggestions.preview(), { taxi: main, crossings: [] });
  assert.deepEqual(previewed, [...paths.keys()]);
  assert.deepEqual(options, [...paths.keys()].map(taxi));
  assert.deepEqual(
    taxiSuggestions([taxi('A'), taxi('B')], 'departure', {
      ...host,
      taxiTraffic: () => [[[500, 0]]],
    }).intents,
    [taxi('B'), taxi('A')],
  );
});

test('SFO suggestions preserve distinct departures and leave all legal routes available', () => {
  for (const { key, routes } of [
    { key: 'sfoSchedule@630+1', routes: ['A F C', 'A L F C'] },
    { key: 'sfoSchedule@1200+1', routes: ['A M', 'B'] },
  ]) {
    const host = createShiftHost(session(key), 'ground');
    host.start();
    const ready = () =>
      Object.values(host.view.planes).find(
        (p) => !p.arrival && p.groundRequest === 'taxi',
      );
    for (let i = 0; i < 60 && !ready(); i++) host.advance(1);
    const aircraft = ready();
    assert.ok(aircraft);
    const options = host.actionOptions(aircraft);
    const { intents } = taxiSuggestions(options, aircraft.id, host);
    assert.equal(intents.length, 3);
    for (const route of routes)
      assert.ok(
        intents.some(
          (intent) => 'action' in intent && intent.destination === route,
        ),
      );
    assert.ok(options.length > intents.length);
    assert.deepEqual(host.actionOptions(aircraft), options);
    assert.equal(host.playerCommands, 0);
  }
});

test('each named entry gets a tap target, even if the default is longer and there are more than three entries', () => {
  const { mission } = session('sfoPacific');
  const paths = ['A X1', 'B X1', 'A X2', 'A Y', 'B Y', 'A Z'];
  const host = {
    mission,
    previewTaxi(_id: string, route: string) {
      const entry = route.split(' ').at(-1);
      return {
        entry,
        isDefaultEntry: entry === 'Z',
        taxi: [
          [0, 0],
          [entry === 'Z' ? 1000 : 100, 0],
        ] as Point[],
        crossings: [],
      };
    },
    taxiTraffic: () => [],
  };
  const { intents } = taxiSuggestions(paths.map(taxi), 'plane', host);
  assert.deepEqual(intents, [
    taxi('A Z'),
    taxi('A X1'),
    taxi('A X2'),
    taxi('A Y'),
  ]);
  assert.deepEqual(
    taxiSuggestions([taxi('A X2'), taxi('A Z')], 'plane', host).intents,
    [taxi('A Z'), taxi('A X2')],
  );
});
