# San Francisco airport scenery sources

- **Orthoimagery:** USDA National Agriculture Imagery Program (NAIP), courtesy of the USGS National Map, [USGSImageryOnly MapServer](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer), retrieved December 14, 2026. This map service describes its CONUS contribution as NAIP and attributes it to USDA and USGS. The precise acquisition date of the SFO mosaic was not verified. [USGS Supporting Themes](https://www.usgs.gov/national-map-supporting-themes) identifies NAIP CONUS imagery as public domain. [National Map terms](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) say National Map data and map services are public domain. No satellite imagery from a commercial consumer mapping product was used.
- **Elevation:** USGS 3D Elevation Program (3DEP), [National Map ImageServer](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer), retrieved December 14, 2026. [USGS notes that 3DEP products are public domain](https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/co/nli_pecora/pecora_22/presentations/TS_1-6_USGS%20DEM%20Historical%20Change%20Detection%20Pecora%202022.pdf#page=8). Elevation was resampled to a 50 m grid; west-side terrain blends into the simulated flat movement-area datum. The DEM is not water depth and must not alter aircraft simulation.
- **Runway geometry cross-check:** [FAA SFO airport diagram, cycle 2611](https://aeronav.faa.gov/d-tpp/2611/00375ad.pdf). Pavement markings and current active configurations can differ; this is game scenery, not a navigation, operations, or training product.

## Terrain asset preparation

The recorded ArcGIS response bounds were used to remove extent padding before resampling the imagery to WebP.

Each 1875 × 2625 WebP maps to 3 × 4.2 km in simulator coordinates. The seam is at x=-700. North/top is z=-2400, south/bottom is z=1800. Origin is 37°37.115′N, 122°22.375′W, using the WGS84 semi-major radius and longitude scale at the origin for a local affine tangent approximation. With horizontal x and south (+z), PlaneGeometry rotated -π/2 and a normal Three.js texture upload give north at the texture's top. All four authoritative game runway centerlines were visually overlaid and agree with the ortho. Across the two tiles, the image payload is 928,994 bytes and covers 6 × 4.2 km.

The terrain helper's procedural microtexture is newly authored code, not externally sourced imagery. Use it on physical runway and taxi surface meshes, leaving the orthophoto as the medium-distance color base.

`src/render/terrain/sfo-terminals.ts` traces the visible central terminal loop, seven boarding fingers, international hall and garages against this same public-domain imagery, then extrudes original silhouettes. Heights and roof appearance are approximations. Refer to the [airport's terminal overview](https://www.flysfo.com/maps/static-maps) for current names and layouts.

Three progressive detail overlays are higher-zoom exports from the same NAIP mosaic: the terminal apron, 28 thresholds and runway intersections, at 0.75 m per output texel, not an estimate of sensor resolution. The color-corrected images carry feathered alpha, physical bounds and hashes. See `src/render/terrain/sfo-detail.ts`.
