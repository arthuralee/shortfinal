import { sfo } from '../airport.ts';
import { createAirportGeometry } from '../../geometry.ts';
import {
  GATE_WAIT,
  PUSHBACK_SPEED,
} from '../../../simulation/movement/aircraft-dynamics.ts';

const { groundDeparture } = createAirportGeometry(sfo);
const DEPARTURE_BUFFER = 60;
const departureLeadTimes = new Map<string, number>();
export function departureLeadTime(
  stand: string,
  runway: string,
  taxiSpeed: number,
) {
  const key = stand + '/' + runway + '/' + taxiSpeed;
  const cached = departureLeadTimes.get(key);
  if (cached !== undefined) return cached;
  const route = groundDeparture(stand, runway);
  if (!route)
    throw new Error('No departure route from ' + stand + ' to ' + runway);
  const travelTime =
    route.pushbackLength / PUSHBACK_SPEED + route.length / taxiSpeed;
  const lead = GATE_WAIT + Math.ceil(travelTime) + DEPARTURE_BUFFER;
  departureLeadTimes.set(key, lead);
  return lead;
}
