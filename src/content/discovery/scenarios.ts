import type { Mission } from '../../game/scenario.ts';
import { loadContent } from './load.ts';

export default loadContent<Mission>('scenarios');
