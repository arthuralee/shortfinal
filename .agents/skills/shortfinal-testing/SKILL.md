---
name: shortfinal-testing
description: Verify Short Final before pushing. Use for simulation changes, browser and WebGL checks, live push-to-talk and OpenAI readbacks, or Worker packaging and authentication changes.
---

# Short Final testing

Run from the repository root on the revision you intend to push. Use the Node version in `.node-version`.

```sh
npm ci
npm test
npm run test:smoke
```

`npm run verify` covers all offline checks here, including `npm run test:e2e:certification` with a disposable airport, missing aircraft assets, the broader WebGL suite and Cloudflare packaging. Run live radio separately when applicable.

`npm test` checks architectural boundaries, type-checks the application, builds the Sites Worker, and runs the tests in `src/**/__tests__/` and `scripts/__tests__/`. Those tests use fixtures and mocked provider responses.

`npm run test:smoke` starts a loopback build of the Sites Worker and runs SFO at one desktop size in Chromium. It uses the Canvas tower view and checks traffic presets, custom times, a click landing clearance, the radio log, pause/resume, and the quick reference. It also exercises live mic capture against simulated endpoints. Check that a speculative readback stays silent until the final transcript and starts before the PCM download ends. The smoke test runs without an API key.

Use `npm run test:e2e` for changes that need coverage across desktop sizes, touch input, or the SFO WebGL tower, terrain and fleet loading, camera controls, and aircraft inspector. Use real pointer actions when checking for overlap or clipping.

Install the browser with `npx playwright install chromium` if needed. If the environment already supplies a compatible Chromium, set `CHROMIUM_PATH` to its executable. In Codex Cloud, use `CHROMIUM_PATH=/usr/bin/chromium` when that path exists. The full suite uses software WebGL in Chromium.

## Live radio

For changes to radio, the shift controller, or shared build and hosting code, run the live browser check with `ffmpeg` available and an authorized `OPENAI_API_KEY` in the environment.

```sh
npm run test:e2e:radio
```

The check feeds a synthesized clearance from `e2e/fixtures/sfo-sia32-28l.webm` through Chromium's virtual microphone. With default settings, expect audio frames during push-to-talk, one commit on release, one final transcript and no upload fallback. Confirm GPT Realtime and PCM playback in the test output. With RADIO_LIVE_TRANSCRIPTION=false expect one recording upload instead. Watch for Singapore 32's runway 28L landing clearance in the recorded 09:12 shift, the radio log readback and playback timing, and the mic disarming when paused. One measured run is a smoke check. For a physical mic or Safari issue, repeat the affected interaction on that hardware or browser.

If the Cloud shell can reach OpenAI through its configured proxy and the Node server reports `provider_host_unreachable`, rerun with `NODE_USE_ENV_PROXY=1` on the repo's Node version. Keep the key in the environment and use loopback for the voice-enabled server. Report a provider error and the step it blocked if the live check stays incomplete.

## Worker builds

Run `npm run build:cloudflare` for Worker, asset packaging, and deployment configuration changes. `npm test` also exercises signed, missing, invalid, and wrong-audience Access tokens with local test fixtures. For an authorized deployment, separately check signed-out access and sign in to verify gameplay and radio on the deployed URL as applicable.

Summarize which end-to-end flows passed, any failures or unverified behavior, and the pushed commit.
