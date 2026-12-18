# SFO evening bank • v5.1 click exercise

Run from the repository root with the Node version in .node-version and Git installed.

```sh
npm ci
node e2e/sfo-review/preview.mjs
```

Open the printed loopback address in a WebGL2 browser. Wait for the 36 aircraft models to load. Choose **SFO · September 30, 2026** and start. Click UAL1243 after about 15 simulated seconds, then Inspect 3D. For SAS936 wait until it holds at 01R, then use Line up & wait, Clear for takeoff and Contact departure when clear. Press T to track and R to reset. Stop the server with Ctrl+C.

This exercise runs only from this command. It copies the client to a fresh ignored directory, applies click-only.diff there and serves static output on 127.0.0.1. It supplies no voice service or keys. Normal npm run dev, builds, authentication and radio remain unchanged. The existing tower status header covers the 28s. Use the individual strips and radar for the 01s.

The [DataSF fixture](../../src/game/data/SFO-BUSY-HOUR.md) records all 76 airline and regional operations during 17:00–18:00 PDT. Three minutes of warm-up and recovery bracket the hour. Strip times are observed references. Arrivals check in 6.5 NM from simulated touchdown, and departures enter the queue 90 seconds before their reference. Player decisions determine results. The routes and buffers are game assumptions.

## Verification

```sh
node e2e/sfo-review/preview.mjs --check
```

Install Chromium through Playwright or set CHROMIUM_PATH to a local Chromium executable. The check validates hashes, type-checks the exercise, tests the full simulated hour and drives the real selector, first and last arrivals, inspector and both 01 departure runways. Only this test build advances time between clicks.

## Rebuild aircraft

The committed self-contained GLBs run without a generator install. To rebuild from the original geometry and paint code in fleet/, install DejaVu Sans and run the following from the root.

```sh
npm ci --prefix e2e/sfo-review
node e2e/sfo-review/rebuild.mjs
```

The generator writes only to a new directory under node_modules and compares the 36 GLBs and flight manifest with sha256.json. Reference builds use Linux x64, Node 24.22.1, Three.js 0.181.0 and Sharp 0.35.6. Font substitutions and rasterizer versions can change image hashes.

## Provenance and limits

Short Final's procedural source constructs fuselage stations, foils, engine intakes, glazing and gear, then paints SVG artwork and packs it into each GLB. No downloaded meshes, photographs or logo bitmaps are included. Three.js GLTFExporter produces the geometry, and Sharp rasterizes original vector paint with DejaVu Sans. The font is not bundled. Airline names and marks belong to their respective owners. This is an unaffiliated simulation.

- Flight data comes from San Francisco International Airport via DataSF under ODC-PDDL-1.0. The linked fixture includes the query and source digest.
- Dimensional references include the [FAA aircraft characteristics database](https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data), [Boeing planning drawings](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf), [Airbus A320 planning data](https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/2024-06/AC_A320_0624.pdf) and [SkyWest CRJ200 specifications](https://files-skywest-com.s3.us-west-2.amazonaws.com/public/Uploads/Documents/FactSheets/FactSheet_CRJ200_UA.pdf).
- [Paint references](fleet/paint-references.json) identify the 17 representative schemes. The [Lufthansa 747-8](https://commons.wikimedia.org/wiki/File:Lufthansa_Boeing_747-8_D-ABYA_FRA.jpg) and [SAS A350](https://www.airbus.com/en/newsroom/press-releases/2019-11-scandinavias-sas-takes-delivery-of-its-first-airbus-a350-xwb) informed silhouette and glazing.
- Equipment and paint are approximations. SkyWest uses United Express branding. UAL507 and UAL948 use distinct GE90 and PW4000 variants. UAL948 registration evidence conflicts. No individual registration is painted or certified. Winglet choices and tail art do not establish exact historical liveries.
