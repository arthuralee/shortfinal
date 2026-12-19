import type { AirportPlanArt } from '../../debug/airport-art.ts';
import { loadContent } from './load.ts';

export default loadContent<AirportPlanArt>('plans');
