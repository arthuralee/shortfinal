# San Francisco airport scenery sources

- **Orthoimagery:** USDA National Agriculture Imagery Program (NAIP), courtesy of the USGS National Map, [USGSImageryOnly MapServer](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer), retrieved December 14, 2026. This map service describes its CONUS contribution as NAIP and attributes it to USDA and USGS. The precise acquisition date of the SFO mosaic was not verified. [USGS Supporting Themes](https://www.usgs.gov/national-map-supporting-themes) identifies NAIP CONUS imagery as public domain. [National Map terms](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) say National Map data and map services are public domain. No satellite imagery from a commercial consumer mapping product was used.
- **Elevation:** USGS 3D Elevation Program (3DEP), [National Map ImageServer](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer), retrieved December 14, 2026. [USGS notes that 3DEP products are public domain](https://edcintl.cr.usgs.gov/downloads/sciweb1/shared/co/nli_pecora/pecora_22/presentations/TS_1-6_USGS%20DEM%20Historical%20Change%20Detection%20Pecora%202022.pdf#page=8). Elevation was resampled to a 50 m grid; west-side terrain blends into the simulated flat movement-area datum. The DEM is not water depth and must not alter aircraft simulation.
- **Pavement:** Taxiway and apron polygons come from the FAA [AM_Taxiway](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/AM_Taxiway/FeatureServer/0) and [AM_Apron](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/AM_Apron/FeatureServer/0) Airport Diagram layers. The SFO snapshot was checked against the [FAA chart effective November 26 to December 24, 2026](https://aeronav.faa.gov/d-tpp/2612/00375ad.pdf). The radar, 2D tower view, and 3D pavement texture use the same outlines. The 3D view uses opaque procedural surfaces and directional runway markings. The orthophoto covers the surrounding land.

## Reproduce the assets

From the repository root, run `npm ci` and `node scripts/build-sfo-terrain.mjs`. The script records the ArcGIS response bounds and removes extent padding before resampling to WebP. Use `--offline` to rebuild from saved inputs and bounds under `raw/`. A fresh fetch may return newer imagery or elevation. The Node image encoder can produce different WebP bytes from the original build, so check alignment and review changes to the recorded asset hashes. The alignment previews under `raw/` are for QA.

The scenery uses a local affine approximation at 37°37.115′ N, 122°22.375′ W, with longitude scaled at the origin using the WGS84 semi-major radius. The four simulation runway centerlines were checked visually against the imagery.

To refresh FAA pavement boundaries, run `node scripts/build-sfo-pavement.mjs`. The optional `--input-dir` reads local copies of `AM_Taxiway.geojson` and `AM_Apron.geojson`. Run `node scripts/build-sfo-infields.mjs` after pavement or runway changes. This closes small gaps at runway joins and estimates the dry grass islands from enclosed areas. Compare the result with the airport diagram, orthophoto, and the movement routes in `src/airports/sfo/taxi-routes.ts`.

`src/airports/sfo/scenery/terrain/sfo-terminals.ts` traces the visible central terminal loop, seven boarding fingers, international hall and garages against this same public-domain imagery, then extrudes original silhouettes. Heights and roof appearance are approximations. Refer to the [airport's terminal overview](https://www.flysfo.com/maps/static-maps) for current names and layouts.

See the [detail overlay notes](SFO-DETAIL.md) for source imagery and alignment verification.

The checked-in airfield overlay was built from seven user-supplied PNGs with visible taxiway changes. The imagery provider, capture date and redistribution terms are unverified. The images were registered to the existing SFO orthophoto through shared features, checked against all four runway axes and the FAA pavement outlines, and blended over the earlier imagery at 1.1 m per texel. The alpha fades back into the existing imagery around the airfield and along the capture edges.

## Tower view markings

The renderer uses the airport's taxi paths, entry points and crossing geometry to draw centerlines and runway holds. Extra traces in `scenery/terrain/sfo-paint.ts` fill gaps outside the simulated route network. These traces are visual only. Edit the airport's ground network separately to change routing.

Runway legends, sign locations, shoulders, stand markings and wear are approximations for the tower view. Sign positions are checked against the paved areas and runway margins. The scenery does not define clearance limits or add new routes.
