# Short Final

A voice-first tower-control game at San Francisco International. **SFO · Evening Bank** starts at 16:57 PDT for the 76 recorded movements from 17:00 to 18:00 on September 30, 2026. **Practice** offers four flights with compressed timing. Both use the same microphone and on-screen controls. See [timing, aircraft and provenance](scripts/fleet/README.md).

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
- `src/render/` contains Canvas and Three.js views and terrain data.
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

The smoke test runs one desktop Practice shift against a loopback build. Use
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

## Adding a shift

Define the airport and mission with [the shared scenario types](src/game/scenario.ts).
Runway directions reference physical pavement, including reciprocal directions.
The controller, parser, radio and picker use the same registered traffic and runway assignments.
Register the mission in [missions.ts](src/game/missions.ts). A basic diagram works
without a custom terrain renderer. Register optional art in [scenery.ts](src/render/scenery.ts).
See the [single-runway test airport](src/game/__tests__/new-airport.test.ts) for a small example.

Flights choose equipment and livery separately from [the fleet catalogue](src/game/data/fleet.json).
The operator and flight number determine the radio callsign. The equipment supplies
the physical variant and UV layout. Only compatible paint can be applied.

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
