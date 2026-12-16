# Short Final

A voice-first tower-control game for the browser. Work a fictional Brookhaven shift or sequence departures and arrivals at a modeled SFO. The SFO practice sessions last an hour with a selectable local start time; the original short shifts are also available.

## Run locally

Requires Node.js 22 or newer. No package install is needed.

```sh
npm test
npm run dev
```

Open [localhost:4173](http://localhost:4173) for click controls. To opt into OpenAI transcription and voices, create an **ignored** `.env.local` from `.env.example` and set `OPENAI_API_KEY` locally. Then run:

```sh
node --env-file=.env.local scripts/dev.mjs
```

The key stays on the local server. The game never sends it to the browser. Voice-enabled development only binds to loopback. Press **Enable mic**, hold **Space** to transmit, and release when done. The local server sends each completed recording to OpenAI for transcription. The app does not save recordings. The Radio Log shows key-up-to-playback timing; the quick reference links to a prerecorded timing check.

## Credits and limits

This is an unaffiliated simulation, not a training aid or navigation reference. Airline marks are used to identify simulated aircraft. Third-party assets have their own terms; see [model credits](MODEL-CREDITS.md), the [graphics credits](public-assets/graphics-credits.html), and the [Three.js license](public-assets/vendor/three-LICENSE.txt).
