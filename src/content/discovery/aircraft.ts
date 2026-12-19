import type { AircraftDefinition } from '../../game/fleet.ts';
import { loadContent } from './load.ts';

export default loadContent<AircraftDefinition>('aircraft');
