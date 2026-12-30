---
name: airport-surface-scenery
description: Build or update airport simulation scenery with accurate runway and taxiway geometry, aircraft ground routes, radar maps, and georeferenced aerial and pavement textures. Use for a new airport, a chart refresh, or fixes for aircraft or markings that appear off pavement.
---

# Airport surface scenery

Work through the simulator's normal entry points. A finished airport uses the same geographic reference for the radar, tower scenery, textures, and aircraft movement. Read [the SFO implementation](references/sfo-example.md) when working in Short Final or looking for a complete example.

## Source the layout

- Identify the airport, the simulator's active runway configuration, and the extent of ground control. Keep the charted airport layout distinct from the airports, runways, and routes enabled in a particular scenario.
- Render the user-provided chart and read its effective dates and labels. Check the current chart with the aviation authority. For US airports start with the [FAA digital terminal procedures](https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/) and the [FAA Airport Diagram GIS data release](https://www.faa.gov/air_traffic/flight_info/aeronav/safety_alerts/media/ADDS_25-01_DPN_Open_Data_Release.pdf). Elsewhere start with the country's AIP or aerodrome mapping data.
- Prefer georeferenced runway, taxiway, apron, building, and stopway polygons. Use the chart for designators, connections, runway crossing locations, displaced thresholds, and published holding positions. Use licensed orthoimagery to check actual alignment and trace missing centerlines. When sources differ, record the dates, resolve visible discrepancies, and document gaps or approximations.
- Keep a reproducible source snapshot or retrieval metadata with the airport assets. Record chart cycle, GIS layer, airport identifier, imagery provider and bounds, retrieval and acquisition dates when known, licenses, and generated asset hashes where the project tracks them. Check final permissions for imagery redistribution.

## Establish shared geometry

- Reuse the project's datum, units, local origin, and axis convention. For Short Final, metres east are +x and metres south are +z. Transform all source geometry into that frame once. Use a projection with acceptable distortion over the whole scene.
- Derive runway axes, paved extents, widths, directional thresholds and reciprocal designators from sourced geometry. Keep the displaced landing threshold distinct from the pavement end and model usable departure entries independently. Give each taxiway, runway intersection, or apron connection a stable identifier.
- Validate polygon geometry before simplification and preserve holes, islands, narrow pavement, and connectivity. Dissolve internal seams only in the render geometry. Keep source designators and connection identities available for routing, signs, and radar labels. Check alignment at three or more distributed landmarks, including runway ends and a terminal-side intersection.
- Feed renderers the same pavement outlines in world coordinates. Draw actual widths and apron shapes in the radar and any fallback view, with designators readable on zoom. Add explicit centerlines or signage where source, scale, and intended use call for them.

## Make aircraft follow the surface

- Trace or import centerlines for each supported entry, exit and taxi connection. Use connected, curved transitions with realistic clearance and inspect joins at tight turns. Ground movement should consume waypoints or graph edges derived from that same geometry. Draw the full field and exercise every route the scenario offers.
- Model separate segments for departure queues, hold-short limits, runway entry, rollout and exit, and taxi after a ground handoff. Queue aircraft on paved routes. When capacity is full, defer or stage traffic at a valid position. Keep vehicle and aircraft separation in the common world frame.
- Model crossings as cleared transitions at charted connectors. Split the path at the hold point so a clearance issued early still follows the existing connector, and require the aircraft to clear the far side before completing a chained handoff. Preserve runway occupancy checks, reject unreachable or already passed exits, and keep fallback exits on valid pavement. Identify any game-specific buffers or scope limits.
- Export the actual movement paths for verification. For dynamic routing, verify reachable edges and representative assembled routes. A path that stays on pavement can still cut a turn too tightly for a widebody, so inspect the relevant airframe envelopes.

## Align imagery and pavement detail

- Use orthorectified, redistributable images. If an export service expands the extent to preserve aspect ratio, reproject or crop from its **returned** extent and CRS into the exact texture bounds. Record ground sample distance when known and distinguish it from output pixel size.
- Check image corner coordinates, north orientation, texture V direction, and tile seams in the target renderer. Use consistent world-space UVs, color space, mipmaps, and filtering. Add higher-resolution detail only where it will help, with feathered, color-matched overlaps and the same world coordinates as the base tile.
- Clip close pavement material and procedural grain to the sourced polygon meshes. Preserve holes and painted details from the aligned ortho. If imagery predates a taxiway change, source a newer tile or repair the affected area against the verified geometry. Keep elevation and visual offsets consistent with the movement surface.

## Verify and deliver

1. Overlay the exported routes, runway axes, pavement edges, and important hold points on the imagery in plan view. Inspect thresholds, intersections, tile edges, and narrow pavement at useful zoom levels. Locate any route over grass, water, buildings, or a runway without the appropriate permission.
2. Check complete path segments against the pavement, including the gaps between successive waypoints. If the project lacks a coverage check, run `npm ci` from the Short Final root, then use [check_routes.mjs](scripts/check_routes.mjs) with projected GeoJSON. Run `node .agents/skills/airport-surface-scenery/scripts/check_routes.mjs --help` for inputs and limitations. Match any geometry tolerance to the source accuracy and investigate visible offsets.
3. Exercise the normal app workflows for line-up, departure, default and named exits, a held and then cleared crossing, ground handoff, queued traffic, and an unsafe landing clearance that results in a separation failure. Check that position changes remain continuous and that the routes only cross a runway under the appropriate clearance.
4. Build and run the project's test suite. Inspect the radar, the 3D textured scene, and the fallback view in the browser if present. State the chart vintage, routes supported, and any approximations that affect the user-visible result.
