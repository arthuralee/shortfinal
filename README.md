# Short Final

A voice-first tower-control game. Select San Francisco International, then pick Easy (06:30), Medium (13:30), or Hard (10:30) for a 30-minute traffic window, or set your own local start time and duration. SFO offers 1,068 recorded jet and regional movements from September 30, 2026. Presets open at the first check-in. Custom shifts open four minutes before the selected period, and all shifts stay open four minutes after it. See the [full-day source notes](src/airports/sfo/scenarios/SFO-FULL-DAY.md).

## Run locally

Use the Node version in [.node-version](.node-version).

```sh
npm ci
npm run dev
```

Open [localhost:4173](http://localhost:4173) for click controls. To opt into OpenAI transcription and voices, create an **ignored** `.env.local` from `.env.example` and set `OPENAI_API_KEY` locally. Then run:

```sh
node --env-file=.env.local scripts/dev.mjs
```

The key stays on the local server. The game never sends it to the browser. Voice-enabled development only binds to loopback. Press **Enable mic**, hold **Space** to transmit, and release when done. The local server sends each completed recording to OpenAI for transcription. The app does not save recordings. The Radio Log shows key-up-to-playback timing; the quick reference links to a prerecorded timing check.

Open [the local debug workbench](http://localhost:4173/debug/) for SFO pavement and route overlays, fleet and livery previews, scenario schedules, and browser asset checks.

## Project layout

- `src/main.ts` starts the browser game. `src/ui/` handles DOM controls and shift setup.
- `src/game/` contains the simulation, aircraft motion, and clearance rules.
- `src/airports/` contains airport packages, each with its own scenarios and optional scenery.
- `src/aircraft/` contains aircraft definitions and their equipment and livery entries.
- `src/render/` contains shared Canvas and Three.js views.
- `src/debug/` contains the workbench, served from `/debug/`.
- `src/radio/` contains the phrase catalog, recording, and playback.
- `src/server/` contains the radio API and the Sites and Cloudflare Worker entry points.
- Each area keeps its tests under `__tests__/`. Browser tests live in `e2e/`.
- `public/` contains models, textures, recordings, and credits served at stable URLs. Both hosts use the same Vite configuration for the game, workbench, and radio timing check.

## Testing

```sh
npm test
npx playwright install chromium
npm run test:smoke
```

The smoke test picks a custom SFO shift against a loopback build. Use
`npm run test:e2e` for desktop and touch coverage, SFO WebGL, and the aircraft
inspector. To use an installed Chromium, set `CHROMIUM_PATH` to its executable.
The [testing skill](.agents/skills/shortfinal-testing/SKILL.md) covers live radio
verification and the checks required before pushing.

`npm run build` bundles the Sites Worker from `src/server/sites.ts` into
`dist/server/index.js`. The local dev server also serves fleet assets and workbench
preview sheets from `dist/client/models/`. A standalone copy of the Sites Worker
requires static routes for `/models/equipment/`, `/models/liveries/`, and
`/models/previews/` under the same access protection.
Cloudflare uses `src/server/cloudflare.ts` and its existing static asset binding
after Access verification. The fleet binaries stay outside both Worker bundles.

## Adding airports, scenarios, and aircraft

| To add | File to create |
| --- | --- |
| An airport | `src/airports/<airport>/airport.ts` |
| A scenario | `src/airports/<airport>/scenarios/<name>.scenario.ts` |
| An aircraft type | `src/aircraft/<type>.json` |

The next build discovers these files automatically. A new airport appears in the debug plan as soon as it has a definition. Add its first scenario to make it playable.

- Default-export an [Airport](src/airports/types.ts) from `airport.ts`. Define each physical runway once and point both directions at that pavement, using `reverse` for the opposite end. The shared renderer uses the airport geometry for the tower, radar, and debug plan. Add `scenery/index.ts` for custom tower and radar rendering or `scenery/plan.ts` for workbench imagery. The [SFO package](src/airports/sfo/) shows both options.
- Default-export the result of [defineScenario](src/game/scenario.ts) from each `.scenario.ts` file. Import the airport from its package and supply the traffic list. Each flight has a callsign (`id`), runway (`rwy`), and spawn time in seconds (`due`). See [SFO Practice](src/airports/sfo/scenarios/practice.scenario.ts).
- In the aircraft JSON, give the type its airframe class and list equipment and optional liveries by ID. Put the GLB in `public/models/equipment/<id>.glb` and the WebP in `public/models/liveries/<id>.webp`. Matching `uv` values allow a livery to be used with an equipment variant. Use those IDs in a flight's `appearance`. See [Boeing 737-800](src/aircraft/b738.json) and the [asset generator](scripts/fleet/README.md).

## Credits and limits

This is an unaffiliated simulation, not a training aid or navigation reference. Airline marks are used to identify simulated aircraft. Third-party assets have their own terms; see [model credits](MODEL-CREDITS.md), the [graphics credits](public/graphics-credits.html), and the [Three.js license](public/vendor/three-LICENSE.txt).

## Cloudflare Worker hosting

The Cloudflare deployment uses one Worker for both the game and its radio API.
The production Worker has a per-Worker Cloudflare Access application for all
traffic. Leave preview URLs disabled. The Worker checks the Access token
signature, issuer, application audience, and expiration before serving assets
or API requests. Cloudflare's Static Assets router does not pass `ctx.access`
to the Worker.

Use Node 24 and `npm ci`. `cloudflare.config.ts` supplies the production team
hostname and Access application audience. For a separate deployment, configure
an Access application for all traffic and set both `CF_ACCESS_TEAM_DOMAIN`
(the bare team hostname) and `CF_ACCESS_AUD` (that application's audience) to
override the defaults. Run `npm test && npm run build:cloudflare`, then
`npm run deploy:cloudflare` with an authorized Cloudflare CLI session.
For Cloudflare Workers Builds, use the same build and deploy commands on
`main` only.

Enable voice by adding `OPENAI_API_KEY` as an encrypted **runtime Worker
secret** in **Settings → Variables and Secrets**, not as a build variable,
repository file, or client setting. No key is necessary to sign in and play
using on-screen controls. After setting the key, verify radio from an
authenticated browser and repeat the signed-out checks.
