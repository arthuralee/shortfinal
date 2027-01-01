# Short Final

**Run the tower at San Francisco International Airport from your browser.** Watch the approach over the bay, work the radio and find a gap to get a departure airborne before the next arrival touches down.

![Morning rush at SFO in Short Final. The 3D tower view looks out over the terminal, with surface radar, approach radar and seven active flight strips below.](docs/sfo-morning-rush.png)

## Take a position

- **Tower** — Clear arrivals to land, line up departures and get aircraft across active runways. The simulator handles Ground.
- **Ground** — Route aircraft from the ramp to the runway. Hold one short of a busy taxiway or have it follow another aircraft through the merge.
- **Tower + Ground** — Work both frequencies and follow each flight from pushback to takeoff or touchdown to parking.

Start with four aircraft in **Practice**. Then try **Morning rush**, work a different runway configuration in [Rainstorm](src/airports/sfo/scenarios/SFO-RAINSTORM.md), or pick any stretch of [1,068 recorded SFO movements](src/airports/sfo/scenarios/SFO-FULL-DAY.md). **Continuous** keeps traffic moving through midnight. Scoring is optional.

## Your first clearance

From a local checkout, use [the pinned Node.js version](.node-version) and run these commands.

```sh
npm ci
npm run dev
```

Open [localhost:4173](http://localhost:4173), choose **Practice** and **Tower**, and start the shift. When Singapore 32 calls in, select its flight strip and clear it to land on 28R. Click or tap to play without an API key. **Hint** suggests a next instruction when you ask.

With [optional voice controls](DEVELOPING.md#run-locally), hold **Space** or the radio button, wait for **Transmitting**, then try your first call.

> Singapore thirty two, runway two eight right, cleared to land.

Release to hear the readback. Voice uses paid OpenAI services. The [player guide](PLAYING.md) covers radio calls, taxi exercises, weather and scoring.

## Inside the simulator

Short Final uses TypeScript and Three.js. See [how a clearance becomes aircraft movement](SIMULATION.md#from-clearance-to-movement), explore [SFO’s airport data](src/airports/sfo/), or read the [design notes](GAME-DESIGN.md).

The [developer guide](DEVELOPING.md) covers replaying a shift, adding airports and aircraft, and hosting the game. Run `npm run ci` before committing for the same clean verification suite GitHub runs on push.

## Credits and limits

Short Final is an independent game for entertainment only. Do not use it for training or navigation. Airline marks are used to identify simulated aircraft. Third-party assets have their own terms. See [model credits](MODEL-CREDITS.md), the [graphics credits](public/graphics-credits.html), and the [Three.js license](public/vendor/three-LICENSE.txt).
