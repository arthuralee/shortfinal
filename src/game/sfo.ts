import { sfo, bank } from './sfo-config.ts';
import { session } from './session.ts';
export const SFO_RUNWAYS = sfo.pavements;
export const sfoTaxiPaths = session(bank.id).taxiPaths;
