import { paints } from '../aircraft/paint.ts';
import { operatorCode } from '../aircraft/identity.ts';

// Original facet meshes in aircraft-local coordinates: forward, starboard, up.
const motifs: Record<string, string> = {
  UAL: 'globe',
  SKW: 'globe',
  JBU: 'tiles',
  DAL: 'delta',
  AAL: 'flag',
  ASA: 'alaska',
  SIA: 'bird',
  SWA: 'sunset',
  BAW: 'flag',
  DLH: 'gold',
  CPA: 'brush',
};
const defaults = {
  word: '',
  body: '#e3e9ec',
  belly: '#b2c0cc',
  fin: '#163b61',
  ink: '#24456c',
  engine: '#bcc8d0',
  motif: 'none',
  stripe: '',
};
export function schemePalette(scheme: string) {
  const code =
    scheme === 'UnitedExpress' ? 'SKW' : (operatorCode(scheme) ?? scheme);
  const paint = paints[code];
  if (!paint) return defaults;
  const [word, fin, ink, engine, belly, body = 'f7f9fb'] = paint;
  return {
    word,
    fin: '#' + fin,
    ink: '#' + ink,
    engine: '#' + engine,
    belly: '#' + belly,
    body: '#' + body,
    motif: motifs[code] ?? 'stripe',
    stripe: fin === ink ? '#d6e3ec' : '#' + ink,
  };
}
