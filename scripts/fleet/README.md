# Aircraft geometry and liveries

The aircraft definitions use `shape` for the mesh recipe and `recipe` for the paint recipe. Omit those fields when supplying a GLB or WebP directly. [Aircraft definitions](../../src/aircraft) · [Flight assignments](../../src/airports/sfo/scenarios/sfo-bank-assets.json)

## Rebuild aircraft

The committed mesh and paint files run without a generator install. To rebuild from the original geometry and paint code in src/, install DejaVu Sans and run the following from the root.

```sh
npm ci --prefix scripts/fleet
node scripts/fleet/rebuild.mjs
```

The generator writes only to a new directory under node_modules and checks all generated files against the committed bytes and sha256.json. Use `node scripts/fleet/rebuild.mjs --write` to update them after an intentional recipe change. Reference builds use Linux x64, Node 24.22.1, Three.js 0.181.0 and Sharp 0.35.6. Font substitutions and rasterizer versions can change image hashes.

## Provenance and limits

Short Final's procedural source constructs fuselage stations, foils, engine intakes, glazing and gear, then paints SVG artwork as standalone WebP textures. No downloaded meshes, photographs or logo bitmaps are included. Three.js GLTFExporter produces the geometry, and Sharp rasterizes original vector paint with DejaVu Sans. The font is not bundled. Airline names and marks belong to their respective owners. This is an unaffiliated simulation.

- The evening bank fixture includes the DataSF query, source digest, and license. [SFO evening bank evidence](../../src/airports/sfo/scenarios/SFO-BUSY-HOUR.md)
- Dimensional references include the [FAA aircraft characteristics database](https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data), [Boeing planning drawings](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf), [Airbus A320 planning data](https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/2024-06/AC_A320_0624.pdf) and [SkyWest CRJ200 specifications](https://files-skywest-com.s3.us-west-2.amazonaws.com/public/Uploads/Documents/FactSheets/FactSheet_CRJ200_UA.pdf).
- [Paint references](src/paint-references.json) identify the original evening bank schemes. The [Lufthansa 747-8](https://commons.wikimedia.org/wiki/File:Lufthansa_Boeing_747-8_D-ABYA_FRA.jpg) and [SAS A350](https://www.airbus.com/en/newsroom/press-releases/2019-11-scandinavias-sas-takes-delivery-of-its-first-airbus-a350-xwb) informed silhouette and glazing.
- Equipment and paint are approximations. UAL948 registration evidence conflicts. Winglet choices and tail art depict representative configurations.
