import { operatorCode, parseCallsign } from '../../aircraft/identity.ts';

export function flightSample(id: string, trait: string) {
  let seed = 2166136261;
  for (const char of id + '/' + trait)
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return (seed >>> 0) / 4294967296;
}

const regional: Record<string, string> = Object.create(null);
for (const [accent, codes] of Object.entries({
  American: 'UAL SKW SWA ASA AAL DAL FFT ABX ATN FDX JBU MXY QXE SCX',
  British: 'BAW VIR',
  Irish: 'EIN',
  Canadian: 'ACA JZA POE ROU WJA FLE',
  Australian: 'QFA VOZ',
  'New Zealand': 'ANZ',
  Singaporean: 'SIA',
  'Hong Kong': 'CPA',
  Japanese: 'JAL ANA TZP',
  Korean: 'KAL AAR APZ',
  French: 'AFR FBU',
  German: 'DLH CFG',
  Scandinavian: 'SAS',
  Indian: 'AIC',
  Mexican: 'AMX',
  Italian: 'ITY',
  Portuguese: 'TAP',
  Turkish: 'THY',
  Vietnamese: 'HVN',
  Filipino: 'PAL',
  Taiwanese: 'EVA CAL SJX',
  'mainland Chinese': 'CCA CSN',
  international: 'UAE SWR LOT FJI CMP TAI',
}))
  for (const code of codes.split(' ')) regional[code] = accent;

const deliveries = [
  'Calm and precise, with clipped vowels.',
  'Relaxed and conversational, with tightly connected words.',
  'Brisk, dry and businesslike, with crisp word endings.',
  'Measured, matter-of-fact, with even stress on the digits.',
  'A touch impatient, very concise and professional.',
];

export function crewDirection(id: string, callsign: string) {
  const call = parseCallsign(callsign);
  const code =
    call.kind === 'airline' ? (operatorCode(call.carrier) ?? call.carrier) : '';
  const local =
    regional[code] ??
    (call.kind === 'registration' && call.registration.startsWith('N')
      ? 'American'
      : 'international');
  const sample = flightSample(id, 'accent');
  const accent =
    local !== 'American'
      ? sample < 0.72
        ? local
        : sample < 0.9
          ? 'international'
          : 'general American'
      : sample < 0.55
        ? 'general American'
        : sample < 0.7
          ? 'western US'
          : sample < 0.82
            ? 'Midwestern US'
            : sample < 0.92
              ? 'southern US'
              : 'international';
  const style =
    deliveries[Math.floor(flightSample(id, 'delivery') * deliveries.length)];
  return (
    'Use a light, natural ' +
    accent +
    ' English accent with clear aviation diction. ' +
    style
  );
}
