# SFO in Short Final

The revision cross-checked a FlightAware copy effective February 22 to March 21, 2024 against the FAA chart effective November 26 to December 24, 2026. Check dates again when refreshing the field. Query the SFO features by airport identifier in [FAA AM_Taxiway](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/AM_Taxiway/FeatureServer/0) and [FAA AM_Apron](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/AM_Apron/FeatureServer/0). Request WGS84 GeoJSON and check that the result is complete. The runway outlines are also available from [FAA AM_Runway](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/ArcGIS/rest/services/AM_Runway/FeatureServer/0). [FAA chart used for the revision](https://aeronav.faa.gov/d-tpp/2612/00375ad.pdf)

## Files to reuse in the simulator

| Project file | What to adapt |
| --- | --- |
| `scripts/build-sfo-pavement.mjs` | Fetch or read airport-specific ArcGIS snapshots, project the outlines, and produce compact render rings and label positions. The `--input-dir` option reproduces an existing source snapshot. |
| `src/airports/sfo/scenery/terrain/sfo-pavement.ts` | Generated pavement polygons with holes and taxiway label anchors. |
| `src/airports/sfo/taxi-routes.ts` | Traced departure queues, runway entry turns, rollout exits, crossing connectors, and ground handoff paths. Uses each assigned runway's local frame. |
| `src/simulation/tower.ts` | Projects the route data into the shared world, feeds motion, and checks clearances. Call `createAirportGeometry(sfo).taxiPaths()` from `src/airports/geometry.ts` to read the actual modeled paths as world coordinate arrays. |
| `src/radio/phraseology/surface-clearance.ts` | Parses named taxiway exits and ordered surface clearances. Exit eligibility is checked against the assigned runway and aircraft position. |
| `src/airports/sfo/scenery/index.ts` and `src/airports/sfo/scenery/world.ts` | Apply the same FAA outlines in the radar, 2D fallback, and 3D. The 3D meshes use world-space texture coordinates and retain the underlying aerial markings. |
| `scripts/build-sfo-terrain.mjs` and `scripts/build-sfo-detail.mjs` | Rebuild the projected NAIP imagery, elevation and higher-resolution detail. The scripts use the actual export bounds and produce alignment previews under `raw/`. |
| `src/simulation/__tests__/sfo.test.ts` and `src/render/__tests__/graphics-assets.test.ts` | Exercise both shifts and compare complete taxi segments against taxiway and active runway pavement while keeping clear of terminal footprints. |

## Coordinate and visual checks

The origin is 37°37.115′ N, 122°22.375′ W. The game uses metres east and south of that origin, with a separate height axis. The two base ortho tiles meet at x=-700 m. The top row is north. The FAA geometry and [USGS National Map NAIP imagery](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer) were overlaid in that frame to inspect runway ends, exit fillets, and the terminal apron. The exact acquisition date of the imagery mosaic was unavailable. For another airport, derive its own origin, bounds, thresholds, operational configuration and texture resolution from source data. See `SFO-TERRAIN.md` for the specific SFO assets and imagery sources.

## Movement checks

- 28R departures stage on C and enter via C2. 28L departures default to the full-length Charlie alignment at the shared hold on F. Foxtrot Two is an alternate intersection entry.
- 28R arrivals exit via T by default and D as an alternate. Their connecting path has a hold-short point before 28L. With a crossing clearance they continue along that connector and then toward the ground handoff boundary.
- 28L arrivals exit via E by default, with T and D as additional exits. Routes continue on the terminal side after handoff. The 01s are active in the recorded Evening Bank. Both enter the runway from taxiway M, with 01L reached via B and 01R via L.
- The FAA coverage test checks departure entries and arrival paths. The Chromium check covered the textured WebGL tower, Canvas fallback, and zoomed radar. Exercise Ground, Tower and combined control with the same routes.
