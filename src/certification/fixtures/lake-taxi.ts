import { sampleDefinition } from './lake.ts';
import { defineScenario } from '../../scenarios/scenario.ts';
import { createTower } from '../../simulation/tower.ts';
import type { Point } from '../../simulation/types.ts';

export const northHold: Point = [90, -10];
export const southHold: Point = [90, -1010];

export function lakeTaxi(
  alpha: Point[],
  bravo: Point[],
  sharedRunway = false,
  matchingCallsigns = true,
) {
  const field = structuredClone(sampleDefinition.airport);
  const airport = {
    ...field,
    pavements: {
      ...field.pavements,
      south: { start: [3000, -1100] as Point, end: [0, -1100] as Point },
    },
    directions: {
      ...field.directions,
      '08': { pavement: 'south', side: -1 as const },
    },
  };
  const mission = defineScenario({
    ...sampleDefinition,
    airport,
    active: ['09', '08'],
    traffic: [
      {
        id: 'alpha',
        callsign: 'UAL 1',
        rwy: '09',
        due: 0,
        type: 'B738',
        color: '#fff',
      },
      {
        id: 'bravo',
        callsign: matchingCallsigns ? 'UAL 1' : 'UAL 2',
        rwy: sharedRunway ? '09' : '08',
        due: 0,
        type: 'B738',
        color: '#fff',
      },
    ],
  });
  // Install synthetic taxi traces in the resolved Lake mission to isolate
  // their junctions from stand admission and pushback reservations.
  const groundRoutes = new Map([
    [
      'alpha',
      {
        taxi: alpha,
        segments: [],
        entry: undefined,
        isDefaultEntry: true,
        pushback: [],
        crossings: [],
        length: 0,
        pushbackLength: 0,
      },
    ],
    [
      'bravo',
      {
        taxi: bravo,
        segments: [],
        entry: undefined,
        isDefaultEntry: true,
        pushback: [],
        crossings: [],
        length: 0,
        pushbackLength: 0,
      },
    ],
  ]);
  return createTower({ ...mission, groundRoutes });
}

export function lakeCrossingTaxi(matchingCallsigns = true) {
  return lakeTaxi(
    [[425, -550], [945, -550], [945, -300], [90, -300], northHold],
    [[600, -375], [600, -1010], southHold],
    false,
    matchingCallsigns,
  );
}
