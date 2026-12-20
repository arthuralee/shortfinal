import type { Mission } from '../../scenarios/scenario.ts';
import { loadContent } from './load.ts';

export default loadContent<Mission>('scenarios');
