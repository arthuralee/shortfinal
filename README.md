# Short Final

A voice-first tower-control game for the browser. Work a fictional Brookhaven shift or sequence departures and arrivals at a modeled SFO. The SFO practice sessions last an hour with a selectable local start time; the original short shifts are also available.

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

## Testing

```sh
npm test
npx playwright install chromium
npm run test:e2e
```

The browser suite runs against a loopback build and checks desktop and touch
clearances, SFO WebGL, and the aircraft inspector. To use an installed Chromium,
set `CHROMIUM_PATH` to its executable. The [testing skill](.agents/skills/shortfinal-testing/SKILL.md)
covers live radio verification and the checks required before pushing.

`npm run build` bundles the Sites Worker from `worker/sites.mjs` into
`dist/server/index.js`. The local dev server serves that artifact. Cloudflare
uses `worker/cloudflare.mjs` and its own static asset binding.

## Credits and limits

This is an unaffiliated simulation, not a training aid or navigation reference. Airline marks are used to identify simulated aircraft. Third-party assets have their own terms; see [model credits](MODEL-CREDITS.md), the [graphics credits](public-assets/graphics-credits.html), and the [Three.js license](public-assets/vendor/three-LICENSE.txt).

## Cloudflare Worker hosting

The Cloudflare deployment uses one Worker for both the game and its radio API.
Configure a per-Worker Cloudflare Access application for all traffic and allow
only your beta testers. Leave preview URLs disabled. The Worker independently
checks the Access token signature, issuer, application audience, and expiration
before serving either assets or API requests. It does not accept an identity
header provided by the browser.

Use Node 24 and `npm ci`. Set the build variables `CF_ACCESS_TEAM_DOMAIN`
(the bare Cloudflare Access hostname) and `CF_ACCESS_AUD` (this app's audience).
Run `npm test && npm run build:cloudflare`, then
`npm run deploy:cloudflare` with an authorized Cloudflare CLI session.
For Cloudflare Workers Builds, use the same build and deploy commands on
`main` only.

Enable voice by adding `OPENAI_API_KEY` as an encrypted **runtime Worker
secret** in **Settings → Variables and Secrets**, not as a build variable,
repository file, or client setting. No key is necessary to sign in and play
using on-screen controls. After setting the key, verify radio from an
authenticated browser and repeat the signed-out checks.
