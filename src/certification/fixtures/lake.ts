import { defineScenario, type Scenario } from '../../scenarios/scenario.ts';

export const sampleDefinition = {
  id: 'lake',
  title: 'Lake',
  brief: '',
  intro: 'Lake Tower',
  guide: '',
  date: '2026-01-01',
  boardDate: 'JAN 1',
  airport: {
    code: 'LKE',
    city: 'Lake',
    name: 'Lake Field',
    frequency: '120.300',
    departure: 'Lakeside Departure',
    pavements: { '09': { start: [3000, 80], end: [0, 80] } },
    directions: { '09': { pavement: '09' } },
    taxi: {
      hold: 90,
      queue: 160,
      entry: [
        [0, 40],
        [-15, 10],
        [-38, 0],
      ],
      turnoff: [
        [-30, 20],
        [-50, 80],
      ],
      apron: [[-115, 105]],
    },
    layout: {
      threshold: 200,
      entry: 90,
      exit: 1300,
      lateExit: 1800,
      clear: 55,
    },
    view: { x: 20, height: 45, z: 250, pan: 0, mobilePan: 0, zoom: 1 },
  },
  active: ['09'],
  start: 0,
  duration: 300,
  approach: 60,
  checkIn: 5000,
  bounds: { xMin: -5500, xMax: 3400, zMin: -900, zMax: 900 },
  traffic: [
    {
      id: 'UAL 1243',
      rwy: '09',
      due: 0,
      arrival: true,
      type: 'B738',
      color: '#fff',
      appearance: { equipment: 'b738-scimitar', livery: 'ual-b738' },
    },
    {
      id: 'UAL 77',
      rwy: '09',
      due: 0,
      type: 'A359',
      color: '#fff',
      appearance: { equipment: 'a359' },
    },
  ],
} satisfies Scenario;

export const lakeExpansion = defineScenario({
  ...sampleDefinition,
  id: 'lake-practice',
  title: 'Lake Practice',
  brief: 'One arrival and one departure',
  traffic: [
    sampleDefinition.traffic[0],
    { ...sampleDefinition.traffic[1], due: 115, type: 'A35K' },
  ],
});
