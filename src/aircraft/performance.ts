type Profile = 'turboprop' | 'regional' | 'narrowbody' | 'widebody' | 'super';
type Wake = 'L' | 'M' | 'H' | 'J';

export interface AircraftPerformance {
  // Speeds and climb are in m/s, acceleration and braking in m/s².
  readonly approach: number;
  readonly rotation: number;
  readonly takeoffAccel: number;
  readonly brake: number;
  readonly taxi: number;
  readonly climb: number;
  readonly exitSpeed: number;
  readonly length: number;
  readonly wingspan: number;
  readonly profile: Profile;
  // ICAO wake turbulence category metadata.
  readonly wake: Wake;
}

type ProfilePerformance = Omit<
  AircraftPerformance,
  'length' | 'wingspan' | 'profile'
>;

// Representative game values informed by EUROCONTROL Aircraft Performance Data.
// https://learningzone.eurocontrol.int/ilp/customs/ATCPFDB/
// Dry-runway braking and fixed speeds model typical operations across weights.
const profiles = {
  turboprop: {
    approach: 57,
    rotation: 60,
    takeoffAccel: 2.3,
    brake: 1.9,
    taxi: 10,
    climb: 6,
    exitSpeed: 12,
    wake: 'M',
  },
  regional: {
    approach: 65,
    rotation: 70,
    takeoffAccel: 2.65,
    brake: 1.85,
    taxi: 11,
    climb: 10,
    exitSpeed: 13,
    wake: 'M',
  },
  narrowbody: {
    approach: 68,
    rotation: 74,
    takeoffAccel: 2.75,
    brake: 1.8,
    taxi: 12,
    climb: 10,
    exitSpeed: 14,
    wake: 'M',
  },
  widebody: {
    approach: 72,
    rotation: 79,
    takeoffAccel: 2.2,
    brake: 1.65,
    taxi: 11,
    climb: 9,
    exitSpeed: 13,
    wake: 'H',
  },
  super: {
    approach: 75,
    rotation: 82,
    takeoffAccel: 1.9,
    brake: 1.55,
    taxi: 10,
    climb: 8,
    exitSpeed: 12,
    wake: 'J',
  },
} satisfies Record<Profile, ProfilePerformance>;

function aircraft(
  profile: Profile,
  length: number,
  wingspan: number,
  overrides?: Partial<ProfilePerformance>,
): AircraftPerformance {
  return Object.freeze({
    ...profiles[profile],
    ...overrides,
    profile,
    length,
    wingspan,
  });
}

// Nominal dimensions in metres from FAA aircraft characteristics and manufacturer
// airport planning data. Spans use a representative wingtip configuration.
// https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data
// https://www.boeing.com/commercial/airports/plan-manuals
const atr72 = aircraft('turboprop', 27.17, 27.05);
const q400 = aircraft('turboprop', 32.84, 28.42, {
  approach: 62,
  rotation: 65,
  takeoffAccel: 2.45,
});
const types = new Map(
  Object.entries({
    AT72: atr72,
    ATR72: atr72,
    DH8D: q400,
    Q400: q400,
    CRJ2: aircraft('regional', 26.77, 21.21, { approach: 67, rotation: 69 }),
    CRJ9: aircraft('regional', 36.37, 24.85, { approach: 67, rotation: 72 }),
    E75L: aircraft('regional', 31.68, 28.65, { approach: 64, rotation: 68 }),
    E295: aircraft('regional', 41.5, 35.12, { approach: 68, rotation: 73 }),
    A319: aircraft('narrowbody', 33.84, 34.1, { approach: 65, rotation: 71 }),
    A320: aircraft('narrowbody', 37.57, 34.1, { approach: 67, rotation: 73 }),
    A20N: aircraft('narrowbody', 37.57, 35.8, { approach: 67, rotation: 73 }),
    A321: aircraft('narrowbody', 44.51, 35.8, { approach: 69, rotation: 76 }),
    A21N: aircraft('narrowbody', 44.51, 35.8, { approach: 70, rotation: 77 }),
    BCS3: aircraft('narrowbody', 38.71, 35.1, { approach: 65, rotation: 70 }),
    B737: aircraft('narrowbody', 33.63, 35.79, { approach: 65, rotation: 70 }),
    B738: aircraft('narrowbody', 39.47, 35.79, { approach: 69 }),
    B739: aircraft('narrowbody', 42.11, 35.79, { approach: 70, rotation: 76 }),
    B38M: aircraft('narrowbody', 39.52, 35.92, { approach: 69 }),
    B39M: aircraft('narrowbody', 42.16, 35.92, { approach: 70, rotation: 76 }),
    B752: aircraft('narrowbody', 47.32, 41.09, {
      approach: 70,
      rotation: 77,
      takeoffAccel: 2.85,
    }),
    B753: aircraft('narrowbody', 54.47, 41.09, {
      approach: 72,
      rotation: 79,
      takeoffAccel: 2.7,
    }),
    A332: aircraft('widebody', 58.82, 60.3, { approach: 71, rotation: 77 }),
    A333: aircraft('widebody', 63.66, 60.3, { approach: 71, rotation: 78 }),
    A339: aircraft('widebody', 63.66, 64),
    A359: aircraft('widebody', 66.8, 64.75, { approach: 71 }),
    A35K: aircraft('widebody', 73.79, 64.75, { approach: 74, rotation: 81 }),
    B744: aircraft('widebody', 70.66, 64.44, { approach: 74, rotation: 81 }),
    B748: aircraft('widebody', 76.25, 68.45, { approach: 75, rotation: 82 }),
    B762: aircraft('widebody', 48.51, 47.57, { approach: 70, rotation: 77 }),
    B763: aircraft('widebody', 54.94, 50.88, { approach: 71, rotation: 78 }),
    B772: aircraft('widebody', 63.73, 60.93),
    B77W: aircraft('widebody', 73.86, 64.8, { approach: 74, rotation: 81 }),
    B788: aircraft('widebody', 56.72, 60.12, { approach: 71, rotation: 77 }),
    B789: aircraft('widebody', 62.81, 60.12),
    B78X: aircraft('widebody', 68.28, 60.12, { approach: 74, rotation: 81 }),
    A388: aircraft('super', 72.72, 79.75),
  }),
);

const fallback = aircraft('narrowbody', 37.57, 34.1, {
  approach: 64,
  rotation: 71,
  takeoffAccel: 3.3,
  brake: 1.9,
  climb: 9,
});

export function performanceFor(
  type: string | undefined,
  fallbackApproach = 64,
): AircraftPerformance {
  return (
    types.get(type ?? '') ??
    (fallbackApproach === fallback.approach
      ? fallback
      : Object.freeze({ ...fallback, approach: fallbackApproach }))
  );
}
