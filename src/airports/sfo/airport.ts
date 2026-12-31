import type { Airport } from '../types.ts';
import { SFO_TAXI_ROUTES } from './taxi-routes.ts';
import { southeastRoutes } from './southeast-routes.ts';
import { SFO_GROUND } from './ground-routes.ts';

// Metres east/south of the diagram reference point. Opposite directions
// use the same physical pavement. Layout offsets are measured from its end.
export const sfo: Airport = {
  code: 'SFO',
  departureHandoff: 'monitor',
  menuImage: '/airports/sfo/menu.jpg',
  location: {
    latitude: 37.619,
    longitude: -122.375,
    timeZone: 'America/Los_Angeles',
  },
  name: 'San Francisco International',
  city: 'San Francisco',
  frequency: '118.700',
  groundFrequency: '121.8',
  arrivalTaxiTarget: 'the ramp',
  ground: SFO_GROUND,
  departure: 'NorCal Departure',
  departureAliases: ['Nor Cal Departure', 'Northern California Departure'],
  pavements: {
    '28R': { start: [-1805, -1128], end: [1390, 561], width: 61 },
    '28L': { start: [-1779, -856], end: [1284, 764], width: 61 },
    '19L': { start: [-716, 1362], end: [512, -973], width: 61 },
    '19R': { start: [-882, 1187], end: [203, -878], width: 61 },
  },
  directions: {
    '28L': { pavement: '28L', routes: SFO_TAXI_ROUTES['28L'] },
    '28R': {
      pavement: '28R',
      // FAA AL-375, Quiet Bridge Visual RWY 28R (9 Jul 2026).
      visualApproach: 'Quiet Bridge',
      routes: SFO_TAXI_ROUTES['28R'],
    },
    '01L': {
      pavement: '19R',
      reverse: true,
      taxiIn: true,
      routes: SFO_TAXI_ROUTES['01L'],
    },
    '01R': {
      pavement: '19L',
      reverse: true,
      taxiIn: true,
      side: -1,
      routes: SFO_TAXI_ROUTES['01R'],
    },
    '19L': { pavement: '19L', routes: southeastRoutes['19L'] },
    '19R': { pavement: '19R', routes: southeastRoutes['19R'] },
    '10L': {
      pavement: '28R',
      reverse: true,
      side: -1,
      layout: { threshold: 0 },
      routes: southeastRoutes['10L'],
    },
    '10R': {
      pavement: '28L',
      reverse: true,
      side: -1,
      layout: { threshold: 0 },
      routes: southeastRoutes['10R'],
    },
  },
  taxi: {
    hold: 100,
    queue: 180,
    entry: [
      [0, 42],
      [-19, 12],
      [-45, 0],
    ],
    turnoff: [
      [-22, 17],
      [-43, 52],
      [-51, 104],
    ],
    apron: [
      [-129, 121],
      [-241, 121],
    ],
  },
  layout: { threshold: 340, entry: 110, exit: 1740, lateExit: 2280, clear: 58 },
  view: { x: -960, z: 760, height: 67, pan: 1.24, mobilePan: 0.89, zoom: 0.84 },
};
export const sfoBounds = { xMin: -2400, xMax: 4700, zMin: -2400, zMax: 3300 };

export default sfo;
