// Wed 2026-12-16 published SFO local timetable snapshot. Runways and
// compressed scenario spawn timing are game inputs, not historical observations.
export const sfoScheduleDate = '2026-12-16';
export const sfoRoster = Object.freeze({
  'SINGAPORE 32': {
    legacyModel: 'singapore-a350',
    from: 'SIN',
    to: 'SFO',
    type: 'A359',
    airframe: 'widebody',
    color: '#ebbd68',
    arrival: true,
    scheduledLocal: '07:50',
  },
  'UNITED 876': {
    legacyModel: 'united-b787',
    from: 'HND',
    to: 'SFO',
    type: 'B772',
    airframe: 'widebody',
    color: '#76a5f7',
    arrival: true,
    scheduledLocal: '11:15',
  },
  'UNITED 234': {
    legacyModel: 'united-b787',
    from: 'SFO',
    to: 'CTS',
    type: 'B789',
    airframe: 'widebody',
    color: '#76a5f7',
    scheduledLocal: '10:30',
  },
  'JETBLUE 2634': {
    legacyModel: 'jetblue-a320',
    from: 'SFO',
    to: 'BOS',
    type: 'A21N',
    airframe: 'narrow',
    color: '#9fc1f0',
    scheduledLocal: '10:30',
  },
});
