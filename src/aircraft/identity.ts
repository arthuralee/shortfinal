export const operators: Record<string, string> = {
  UAL: 'United',
  ACA: 'Air Canada',
  SAS: 'Scandinavian',
  SKW: 'SkyWest',
  SWA: 'Southwest',
  ASA: 'Alaska',
  CFG: 'Condor',
  AAL: 'American',
  DAL: 'Delta',
  FLE: 'Flair',
  APZ: 'Air Premia',
  HVN: 'Vietnam Airlines',
  DLH: 'Lufthansa',
  CMP: 'Copa',
  UAE: 'Emirates',
  EIN: 'Shamrock',
  FFT: 'Frontier',
  AAR: 'Asiana',
  ABX: 'Abex',
  AFR: 'Air France',
  AIC: 'Air India',
  AMX: 'Aeromexico',
  ANA: 'All Nippon',
  ANZ: 'New Zealand',
  ATN: 'Air Transport',
  BAW: 'Speedbird',
  CAL: 'Dynasty',
  CCA: 'Air China',
  CPA: 'Cathay',
  CSN: 'China Southern',
  EVA: 'Eva',
  FBU: 'French Bee',
  FDX: 'FedEx',
  FJI: 'Fiji',
  ITY: 'Itarrow',
  JAL: 'Japan Air',
  JBU: 'JetBlue',
  JZA: 'Jazz',
  KAL: 'Korean Air',
  LOT: 'Lot',
  MXY: 'Breeze',
  PAL: 'Philippine',
  POE: 'Porter',
  QXE: 'Horizon',
  ROU: 'Rouge',
  SCX: 'Sun Country',
  SIA: 'Singapore',
  SJX: 'Starwalker',
  SWR: 'Swiss',
  TAI: 'Taca',
  TAP: 'Air Portugal',
  THY: 'Turkish',
  TZP: 'Zipair',
  VIR: 'Virgin',
  WJA: 'WestJet',
};
const operatorCodes = new Map(
  Object.entries(operators).map(([code, name]) => [name.toUpperCase(), code]),
);

export function operatorCode(name: string) {
  const key = name.toUpperCase();
  return Object.hasOwn(operators, key) ? key : operatorCodes.get(key);
}

export function radioCarrierName(carrier: string) {
  const code = operatorCode(carrier);
  return code
    ? operators[code]
    : carrier
        .split(' ')
        .map((word) => word[0] + word.slice(1).toLowerCase())
        .join(' ');
}

export function radioCarrierAliases(carrier: string) {
  const name = radioCarrierName(carrier);
  return [
    ...new Set(
      [
        carrier,
        name,
        operatorCode(carrier),
        name === 'Singapore' ? 'Singapore Airlines' : undefined,
        name === 'JetBlue' ? 'Jet Blue' : undefined,
      ].filter((value) => value !== undefined),
    ),
  ];
}

export function parseCallsign(raw: string) {
  const callsign = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  const airline =
    /^([A-Z][A-Z0-9]*(?: [A-Z][A-Z0-9]*)*) (\d{1,5})([A-Z]{0,3})$/.exec(
      callsign,
    );
  if (airline) {
    const [, carrier, digits, suffix] = airline;
    return { kind: 'airline', callsign, carrier, digits, suffix } as const;
  }
  if (
    /^(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d)[A-Z][A-Z0-9]{0,3}-?[A-Z0-9]{1,5}$/.test(
      callsign,
    ) ||
    /^[A-Z]{1,2}-[A-Z]{3,5}$/.test(callsign)
  ) {
    return {
      kind: 'registration',
      callsign,
      registration: callsign.replace('-', ''),
    } as const;
  }
  throw new Error(
    'Invalid radio callsign "' +
      raw +
      '". Supply a callsign for an opaque flight ID.',
  );
}

export function flightIdentity(
  id: string,
  flight: {
    callsign?: string;
    stripIdent?: string;
    flight?: string;
    operator?: string;
  },
) {
  const call = parseCallsign(flight.callsign ?? id);
  const operator =
    flight.operator ??
    (call.kind === 'airline' ? operatorCode(call.carrier) : undefined);
  const short =
    call.kind === 'airline' && operator
      ? operator + call.digits + call.suffix
      : call.callsign;
  return {
    callsign: call.callsign,
    operator,
    stripIdent: flight.stripIdent ?? flight.flight ?? short,
  };
}
