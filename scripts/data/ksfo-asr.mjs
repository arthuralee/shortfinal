// KSFO Ground/Tower, 2026-12-27 0430Z. See scripts/atc-asr.md for review criteria.
export const recordingSha256 =
  '8b2f068a364b1cf6db6644991e59aef9102985774e0113da8cd5d98c27278329';

function clip(channel, startMs, endMs, terms, status = 'provisional') {
  return {
    id: channel + '-' + startMs,
    channel,
    startMs,
    endMs,
    terms,
    status,
  };
}

export const clips = [
  clip('ground', 0, 4260, { route: 'whiskey bravo' }),
  clip('ground', 8540, 13840, {
    callsign: 'southwest 2749',
    route: 'whiskey bravo',
  }),
  clip('ground', 17520, 28180, {
    runway: '1 right',
    action: 'taxi via',
    route: 'whiskey bravo hotel alpha alpha 1',
  }),
  clip('ground', 63240, 67500, {
    action: 'reset your transponder',
    squawk: '4252',
  }),
  clip('ground', 148240, 153020, { route: 'alpha hotel bravo' }),
  clip('ground', 159420, 166100, {
    action: 'right turn',
    route: 'bravo tango alpha',
  }),
  clip('ground', 294020, 300500, {
    callsign: 'delta 1088',
    runway: '1 right',
    action: 'give way',
  }),
  clip('ground', 300800, 305420, {
    callsign: 'delta 1088',
    route: 'alpha alpha 1',
    runway: '1 right',
  }),
  clip('ground', 419400, 430280, {
    callsign: 'american 2933',
    route: 'hotel alpha',
  }),
  clip('ground', 994300, 1006520, {
    action: 'right turn',
    route: 'alpha lima',
  }),
  clip('ground', 1102500, 1109020, {
    action: 'continue via',
    route: 'tango alpha',
  }),
  clip('ground', 1521320, 1534700, {
    destination: 'alpha charlie victor',
    procedure: 'via the sid',
  }),
  clip('ground', 1625100, 1629620, { frequency: '135.1' }),
  clip('ground', 1688380, 1692580, { action: 'taxi via', route: 'alpha' }),
  clip('tower', 2840, 5680, {
    callsign: 'united 1094',
    location: 'quebec',
    action: 'hold short',
  }),
  clip('tower', 9520, 12700, { callsign: 'united 1094', action: 'hold short' }),
  clip('tower', 18880, 24840, {
    callsign: 'united 1094',
    location: 'delta',
    action: 'hold short',
  }),
  clip('tower', 144460, 151380, { runway: '1 left' }),
  clip('tower', 429720, 435460, { runway: '1 left' }),
  clip('tower', 691400, 695920, { frequency: '135.1' }),
  clip('tower', 1195320, 1198440, { runway: '1 left' }),
  clip('tower', 1293500, 1296480, { runway: '28 left' }),
  clip('tower', 1297600, 1302200, { runway: '1 right' }),
  clip('tower', 1448620, 1451060, {
    action: 'turn left',
    handoff: 'contact ground',
  }),
  clip('tower', 1463760, 1471800, { callsign: 'united 1272' }),
  clip('tower', 1544020, 1547640, { action: 'turn left' }),
  clip('tower', 1642760, 1647460, { traffic: 'six mile final' }),
  clip('tower', 1647840, 1658680, {
    callsign: 'delta 363',
    traffic: 'heavy dreamliner',
    action: 'cleared to land',
  }),
];
