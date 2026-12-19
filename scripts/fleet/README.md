# Aircraft geometry and liveries

[The aircraft definitions](../../src/aircraft) list 23 equipment meshes and 35 WebP
atlases. A `shape` selects a mesh recipe, and a livery's `recipe` selects generated paint for its UV layout. Omit those fields when supplying your own GLB or WebP. The
[flight assignments](../../src/airports/sfo/scenarios/sfo-bank-assets.json) select both independently.
UAL1243 and ASA1407 share a scimitar 737-800. UAL507 and UAL948 share United paint
on distinct 777-200 engine variants. SKW4632 uses the SkyWest callsign and United
Express artwork. The renderer caches geometry and textures separately and clones
materials per combination. Unknown or mismatched paint gives a neutral finish.
The recorded bank requires every assignment to have compatible paint and every
referenced resource to load. The four original static and Practice GLBs remain separate.

## SFO evening bank

The [DataSF fixture](../../src/airports/sfo/scenarios/SFO-BUSY-HOUR.md) records all 76 airline and regional operations during 17:00–18:00 PDT. Three minutes of warm-up and recovery bracket the hour. Strip times are observed references. Arrivals check in 6.5 NM from simulated touchdown, and departures enter the queue 90 seconds before their reference. Player decisions determine results. The routes and buffers are game assumptions.

## Rebuild aircraft

The committed mesh and paint files run without a generator install. To rebuild from the original geometry and paint code in src/, install DejaVu Sans and run the following from the root.

```sh
npm ci --prefix scripts/fleet
node scripts/fleet/rebuild.mjs
```

The generator writes only to a new directory under node_modules and checks all 58 files against the committed bytes and sha256.json. Use `node scripts/fleet/rebuild.mjs --write` to update them after an intentional recipe change. Reference builds use Linux x64, Node 24.22.1, Three.js 0.181.0 and Sharp 0.35.6. Font substitutions and rasterizer versions can change image hashes.

## Provenance and limits

Short Final's procedural source constructs fuselage stations, foils, engine intakes, glazing and gear, then paints SVG artwork as standalone WebP textures. No downloaded meshes, photographs or logo bitmaps are included. Three.js GLTFExporter produces the geometry, and Sharp rasterizes original vector paint with DejaVu Sans. The font is not bundled. Airline names and marks belong to their respective owners. This is an unaffiliated simulation.

- Flight data comes from San Francisco International Airport via DataSF under ODC-PDDL-1.0. The linked fixture includes the query and source digest.
- Dimensional references include the [FAA aircraft characteristics database](https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data), [Boeing planning drawings](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf), [Airbus A320 planning data](https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/2024-06/AC_A320_0624.pdf) and [SkyWest CRJ200 specifications](https://files-skywest-com.s3.us-west-2.amazonaws.com/public/Uploads/Documents/FactSheets/FactSheet_CRJ200_UA.pdf).
- [Paint references](src/paint-references.json) identify the 17 representative schemes. The [Lufthansa 747-8](https://commons.wikimedia.org/wiki/File:Lufthansa_Boeing_747-8_D-ABYA_FRA.jpg) and [SAS A350](https://www.airbus.com/en/newsroom/press-releases/2019-11-scandinavias-sas-takes-delivery-of-its-first-airbus-a350-xwb) informed silhouette and glazing.
- Equipment and paint are approximations. SkyWest uses United Express branding. UAL507 and UAL948 use distinct GE90 and PW4000 variants. UAL948 registration evidence conflicts. No individual registration is painted or certified. Winglet choices and tail art do not establish exact historical liveries.
