import type { Airport } from '../airports/types.ts';

// Seconds from local midnight, true degrees, knots, statute miles and feet AGL.
export interface WeatherReport {
  at: number;
  windDirection: number;
  windSpeed: number;
  gust?: number;
  visibilitySM: number;
  ceiling: number;
  rain: number;
  cloud: number;
}

export interface Conditions {
  report?: WeatherReport;
  sun: [number, number, number];
  daylight: number;
  twilight: number;
  visibility: number;
  cloud: number;
  rain: number;
  windSpeed: number;
  windDirection: number;
  seconds: number;
}

export const forecasts = {
  fair: {
    cloud: 0.18,
    visibility: 16093,
    rain: 0,
    windSpeed: 8,
    windDirection: 260,
  },
  fog: {
    cloud: 0.92,
    visibility: 3200,
    rain: 0,
    windSpeed: 5,
    windDirection: 240,
  },
  rain: {
    cloud: 0.98,
    visibility: 6400,
    rain: 0.82,
    windSpeed: 15,
    windDirection: 230,
  },
};
export type Weather = keyof typeof forecasts;
const rad = Math.PI / 180;
function smooth(low: number, high: number, x: number) {
  const v = Math.min(1, Math.max(0, (x - low) / (high - low)));
  return v * v * (3 - 2 * v);
}

// Offset at local noon for the scheduled date. Scenarios run on a linear
// local clock, including on days when civil clocks change.
function zoneHours(noon: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  }).formatToParts(noon);
  const offset = parts
    .find((p) => p.type === 'timeZoneName')
    ?.value.match(/([+-])(\d+):(\d+)/);
  return offset
    ? (offset[1] === '-' ? -1 : 1) *
        (Number(offset[2]) + Number(offset[3]) / 60)
    : 0;
}

export function localConditions(
  airport: Pick<Airport, 'location'>,
  date: string,
  weather: Weather,
  reports?: readonly WeatherReport[],
) {
  const noon = new Date(date + 'T12:00:00Z');
  const site = airport.location;
  const lat = (site?.latitude ?? 0) * rad;
  const valid = Number.isFinite(noon.getTime());
  const day = valid
    ? (noon.getTime() - Date.UTC(noon.getUTCFullYear(), 0, 1)) / 86400000 + 0.5
    : 81;
  const zone = site && valid ? zoneHours(noon, site.timeZone) : 0;
  const b = (360 / 365) * (day - 81) * rad;
  const declination = 23.44 * rad * Math.sin(b);
  const equation =
    9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const noonSeconds =
    43200 -
    (site && valid ? (site.longitude - zone * 15) * 240 + equation * 60 : 0);
  const forecast = forecasts[weather];
  return (seconds: number): Conditions => {
    const angle = ((seconds - noonSeconds) * Math.PI) / 43200;
    const northPole = Math.sin(declination);
    const meridian = Math.cos(declination) * Math.cos(angle);
    const altitude = Math.sin(lat) * northPole + Math.cos(lat) * meridian;
    const drift =
      Math.sin(seconds / 349) * 0.65 + Math.sin(seconds / 116) * 0.35;
    const report = reports?.findLast((r) => seconds >= r.at);
    const sky = {
      seconds,
      sun: [
        -Math.cos(declination) * Math.sin(angle),
        altitude,
        Math.sin(lat) * meridian - Math.cos(lat) * northPole,
      ] as Conditions['sun'],
      daylight: smooth(-0.115, 0.185, altitude),
      twilight:
        smooth(-0.17, -0.025, altitude) * (1 - smooth(0.01, 0.235, altitude)),
    };
    if (report) {
      // METAR gives the peak, not individual gust times. Keep bursts replayable.
      const peak = report.gust ?? report.windSpeed;
      const elapsed = seconds - report.at;
      const burst =
        Math.max(0, Math.sin(elapsed / 7 + Math.sin(elapsed / 13))) ** 6;
      return {
        ...sky,
        report,
        cloud: report.cloud,
        rain: report.rain,
        windDirection: report.windDirection,
        windSpeed: report.windSpeed + (peak - report.windSpeed) * burst,
        visibility: report.visibilitySM * 1609.344,
      };
    }
    return {
      ...sky,
      cloud: forecast.cloud,
      windDirection: forecast.windDirection + Math.round(drift * 6),
      windSpeed: forecast.windSpeed + Math.round(drift * 2),
      visibility:
        forecast.visibility * (weather === 'fair' ? 1 : 1 + drift * 0.21),
      rain: forecast.rain * (1 + drift * 0.19),
    };
  };
}
