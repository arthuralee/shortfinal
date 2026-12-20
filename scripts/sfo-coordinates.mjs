export const originLat = 37 + 37.115 / 60;
export const originLon = -(122 + 22.375 / 60);
const metresPerDegree = (Math.PI * 6378137) / 180;
const metresPerLongitudeDegree =
  Math.cos((originLat * Math.PI) / 180) * metresPerDegree;

export function toLocal(lon, lat) {
  return [
    (lon - originLon) * metresPerLongitudeDegree,
    (originLat - lat) * metresPerDegree,
  ];
}

// World rectangles list west, north, east, south. ArcGIS takes west, south, east, north.
export function geographicBounds([xMin, zMin, xMax, zMax]) {
  return [
    originLon + xMin / metresPerLongitudeDegree,
    originLat - zMax / metresPerDegree,
    originLon + xMax / metresPerLongitudeDegree,
    originLat - zMin / metresPerDegree,
  ];
}

export function round(value, places = 2) {
  return Number(value.toFixed(places));
}
