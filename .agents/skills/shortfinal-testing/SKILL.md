---
name: shortfinal-testing
description: Verify Short Final before pushing. Use for simulation changes, browser and WebGL checks, live push-to-talk and OpenAI readbacks, or Worker packaging and authentication changes.
---

# Short Final testing

Use the Node version in `.node-version`. From the repository root, run the GitHub Actions suite on the final changes before committing.

```sh
npm run ci
```

`npm run ci` reinstalls locked dependencies and runs `npm run verify` with the Playwright browser and without local radio overrides. This includes smoke, gameplay, mocked radio, rendering, the disposable airport check and Cloudflare packaging. A passing run covers the pre-push offline checks for the same tree. Repeat if integration changes it. Run live radio separately when applicable.

`npm test` checks architectural boundaries, checks strict application and browser types plus unit fixture types, builds the Sites Worker, and runs the tests in `src/**/__tests__/` and `scripts/__tests__/`. Those tests use fixtures and mocked provider responses.

Use `npm run test:quick` during development. The smoke suite covers startup, an arrival clearance, radio presentation and mocked mic capture in Chromium. The smoke scenario also checks desktop layout at three widths. Run `npm run test:e2e` for gameplay, radio, touch coverage, WebGL, camera controls and the debug aircraft viewer. Use real pointer actions when checking for overlap or clipping. Check that speculative speech stays silent until the final transcript. These offline suites need no API key.

For standalone browser checks, install the browser with `npx playwright install --only-shell chromium` or use `CHROMIUM_PATH` to select a compatible Chromium. The full suite uses software WebGL in Chromium.

## Live radio

For changes to radio, the shift controller, or shared build and hosting code, run the live browser check with `ffmpeg` available and an authorized `OPENAI_API_KEY` in the environment.

```sh
npm run test:e2e:radio
```

The check feeds a synthesized clearance from `e2e/fixtures/sfo-sia32-28l.webm` through Chromium's virtual microphone. With default settings, expect audio frames during push-to-talk, one commit on release, one final transcript and no upload fallback. Confirm GPT Realtime and PCM playback in the test output. With RADIO_LIVE_TRANSCRIPTION=false expect one recording upload instead. Watch for Singapore 32's runway 28L landing clearance in the recorded 09:12 shift, the radio log readback and playback timing, and the mic disarming when paused. One measured run is a smoke check. For a physical mic or Safari issue, repeat the affected interaction on that hardware or browser.

If the Cloud shell can reach OpenAI through its configured proxy and the Node server reports `provider_host_unreachable`, rerun with `NODE_USE_ENV_PROXY=1` on the repo's Node version. Keep the key in the environment and use loopback for the voice-enabled server. Report a provider error and the step it blocked if the live check stays incomplete.

## Worker builds

Run `npm run build:cloudflare` for Worker, asset packaging, and deployment configuration changes. Run `npm run test:access` for password sign-in, missing configuration, session expiry, rate limiting and protected assets and radio routes. These tests also run in `npm test`. For an authorized deployment, separately check signed-out access and sign in to verify gameplay and radio on the deployed URL as applicable.

Summarize which end-to-end flows passed, any failures or unverified behavior, and the pushed commit.
