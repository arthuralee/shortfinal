// Rebuild with scripts/build-sfo-detail.mjs. Alpha is already feathered.
export const SFO_DETAIL_SOURCE={
  "agency": "USDA National Agriculture Imagery Program; USGS National Map",
  "serviceUrl": "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer",
  "retrieved": "2026-12-14",
  "acquisition": "Exact SFO image acquisition dates not verified; endpoint copyright reports June 2024 refresh.",
  "license": "Public Domain (underlying USDA imagery)",
  "licenseUrl": "https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map",
  "originLat": 37.61858333333333,
  "originLon": -122.37291666666667,
  "horizontalReference": "Local equirectangular meters based on WGS84 radius and longitude scale at origin, x east, z south; export EPSG:4326 corrected to returned extent",
  "totalBytes": 554852
};
export const SFO_DETAIL=[
  {
    "url": "/terrain/sfo-detail-apron.webp",
    "xMin": -1540,
    "xMax": -345,
    "zMin": -350,
    "zMax": 915,
    "width": 1594,
    "height": 1687,
    "metersPerTexel": 0.75,
    "edgeFeatherMeters": 96,
    "embeddedAlpha": true,
    "bytes": 286178,
    "sha256": "6920079d4655995ce71c4b5e573037096c5021b32d0bd0d4707663db797c7614",
    "source": "usgs"
  },
  {
    "url": "/terrain/sfo-detail-threshold.webp",
    "xMin": 500,
    "xMax": 1530,
    "zMin": 95,
    "zMax": 948,
    "width": 1374,
    "height": 1138,
    "metersPerTexel": 0.75,
    "edgeFeatherMeters": 86,
    "embeddedAlpha": true,
    "bytes": 134840,
    "sha256": "11382e2c6b8338777531a1748f1f824e0e5de0897b499c8ca66f421446fa2c1b",
    "source": "usgs"
  },
  {
    "url": "/terrain/sfo-detail-intersection.webp",
    "xMin": -505,
    "xMax": 665,
    "zMin": -410,
    "zMax": 350,
    "width": 1560,
    "height": 1014,
    "metersPerTexel": 0.75,
    "edgeFeatherMeters": 96,
    "embeddedAlpha": true,
    "bytes": 133834,
    "sha256": "c81d1dd3590152afead105caa5cef21881e451f0446b04086a4760bf4e5a8781",
    "source": "usgs"
  }
];
