import type { Airport } from '../../airports/types.ts';
import { loadContent } from './load.ts';

export default loadContent<Airport>('airports');
