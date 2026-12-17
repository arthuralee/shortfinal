---
name: shortfinal-testing
description: Verify Short Final before pushing. Use for simulation changes, browser and WebGL checks, live push-to-talk and OpenAI readbacks, or Worker packaging and authentication changes.
---

# Short Final testing

Run from the repository root on the revision you intend to push. Use the Node version in `.node-version`.

```sh
npm ci
npm test
npm run test:e2e
```

`npm test` type-checks the application, builds the Sites Worker, and runs the tests in `src/**/__tests__/`. Those tests use fixtures and mocked provider responses.

`npm run test:e2e` starts and stops its own loopback server and exercises the bundled Vite pages through the built Sites Worker in Chromium with no API key. It verifies Brookhaven click clearances at 1280×720, 1440×900, and 1920×1080, a phone-sized touch clearance, the radio log, and pause/resume. It also verifies SFO practice setup, WebGL, terrain and model loading, tower camera controls, and the aircraft inspector. Use real pointer actions when checking for overlap or clipping.

Install the browser with `npx playwright install chromium` if needed. If the environment already supplies a compatible Chromium, set `CHROMIUM_PATH` to its executable. In Codex Cloud, use `CHROMIUM_PATH=/usr/bin/chromium` when that path exists. The test uses software WebGL in Chromium.

## Live radio

For changes to radio, the shift controller, or shared build and hosting code, run the live browser check with `ffmpeg` available and an authorized `OPENAI_API_KEY` in the environment.

```sh
npm run test:e2e:radio
```

The check feeds the repo's prerecorded clearance through Chromium's virtual microphone. Release of Space triggers one live upload. Watch for Singapore 32's runway 28R landing clearance, the radio log readback and playback timing, and the mic disarming when paused. One measured run is a smoke check. For a physical mic or Safari issue, repeat the affected interaction on that hardware or browser.

If the Cloud shell can reach OpenAI through its configured proxy and the Node server reports `provider_host_unreachable`, rerun with `NODE_USE_ENV_PROXY=1` on the repo's Node version. Keep the key in the environment and use loopback for the voice-enabled server. Report a provider error and the step it blocked if the live check stays incomplete.

## Worker builds

Run `npm run build:cloudflare` for Worker, asset packaging, and deployment configuration changes. `npm test` also exercises signed, missing, invalid, and wrong-audience Access tokens with local test fixtures. For an authorized deployment, separately check signed-out access and sign in to verify gameplay and radio on the deployed URL as applicable.

Summarize which end-to-end flows passed, any failures or unverified behavior, and the pushed commit.
