import { missions } from '../../scenarios/missions.ts';
import { radioManifests } from '../radio-manifest.ts';
import { radioRegistry } from '../../scenarios/radio.ts';
export default radioRegistry(radioManifests(missions));
