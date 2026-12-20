import type { AircraftDefinition } from '../../aircraft/catalog.ts';
import { loadContent } from './load.ts';

export default loadContent<AircraftDefinition>('aircraft');
