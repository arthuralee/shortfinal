import { bank, practice } from './sfo-config.ts';
import { register } from './scenario.ts';
export const missions = register([bank, practice]);
export const defaultMission = bank;
