# Playing Short Final

New to the tower? [Start a Practice shift](README.md#your-first-clearance) with click controls or [set up voice](DEVELOPING.md#run-locally) to speak to pilots.

## Choose a session

- **Scenarios** includes four-aircraft Practice and three 30-minute windows of recorded traffic. Try Early morning (06:30) for light traffic, Afternoon operations (13:30) for moderate traffic or Morning rush (10:30) for heavy traffic. Ramp release uses the afternoon traffic with a six-minute outbound hold. [Rainstorm](src/airports/sfo/scenarios/SFO-RAINSTORM.md) puts you in southeast flow on December 27, 2023 (14:15–14:45 PST). Land 11 arrivals on the 19s and release 15 departures on the 10s. Arrivals exiting 19L at Mike need clearance across 19R.
- **Custom** lets you select a time range on the traffic chart or enter a local start time and duration. Choose **Set minutes…** for an exact length ending by midnight. Choose **Continuous** to repeat the recorded day with active aircraft still under control at midnight. Use **Next call** during a lull and **Pause → End session** to debrief.

Recorded windows that match a scenario open at the first check-in. Other timed windows open four minutes early. Both stay open four minutes after the selected period and can run up to four more minutes to finish automated parking.

**Scoring** is optional. Each aircraft counts once, on parking or departure handoff. For Ground, the outbound movement ends at the final transfer to Tower. A movement earns 100 points, a runway conflict costs 25 and a close pass costs 150. Warnings involving only aircraft outside your positions are excluded from scoring. Loss of separation ends the session with zero points. Finish a timed shift or scenario with one movement for one star, half the schedule for two, or at least 75% and no close passes for three. Personal bests are local to this browser, position and shift. Continuous and manually ended sessions have no star rating.

## Choose a position

- **Tower** works arrivals, departures and runway crossings. Simulated Ground handles taxi.
- **Ground** handles taxi between Ramp and Tower. Ramp manages pushback and final parking. You can hold a pushback, choose a departure route, hold or resume taxi, and clear an arrival to parking. Transfer aircraft to Tower at active runway crossings and at the departure hold. Issue crossings of inactive runways yourself.
- **Tower + Ground** leaves both positions to you. Start with Practice or a quiet window. Select **Both** to transmit on both frequencies, or select a single position to limit voice and click controls. The addressed aircraft acts once. Use the Air and Surface radar selector to switch views.

Try a one-minute SFO window at **10:30** as Ground. Select UAL573 after pushback. Hover over or focus a taxi option to preview its path on Surface radar. The Foxtrot Charlie route crosses 01L, 01R and 28L. The longer perimeter route crosses only 28L. Try “United five seventy three, taxi to runway two eight right via Foxtrot Charlie.” At each runway hold, say “United five seventy three, contact Tower.” Taxi clearance alone never authorizes a runway crossing.

While UAL573 taxis on Alpha, try “United five seventy three, hold short of taxiway Kilo.” Once stopped, say “United five seventy three, revised taxi instructions, taxi via Lima Foxtrot Charlie.” The pilot reads back the remaining route and stops for 28L. A single turn such as “turn right on Bravo” needs one unambiguous continuation. “Continue taxi” releases a taxi hold while preserving any traffic order. If the aircraft is already moving without a hold, it cancels the traffic order. Use “give way to” at a merge or “follow” on shared pavement, followed by the traffic’s full callsign.

To include the first runway hold in a departure clearance, try **10:45** on Ground. Say “United twenty-three eighty, runway two eight left, taxi via Alpha Foxtrot, hold short runway one left.” The pilot includes Charlie, the default entry, in the readback. A later crossing cannot replace the first hold. To correct a route in one transmission, say “correction” and repeat the complete clearance. If the original contains a hold limit, issue fresh instructions separately.

At a merge, combine a traffic order with a route by voice. For example, “United one, give way to United two, then continue via Alpha Alpha one.” Or say “United one, after United two, continue via Alpha Alpha one.” Use the actual callsigns and a complete available route. A unique carrier or CRJ description also works. For “the United coming from your right” or “the opposite-direction CRJ”, the view from the addressed cockpit and the other aircraft’s motion must match. The aircraft must meet within the 240-metre lookahead. The pilot waits until the named traffic passes before automatically continuing. After 35 seconds stopped, the crew reports the wait once. If the target changes route or leaves the expected phase, check the traffic and issue fresh instructions.

To try this at SFO, open a seven-minute Ground window at **20:01**. In a simulation with immediate readbacks, issue these three calls at the elapsed times below. Watch LOT37 wait for SWR39, report the delay, then move. Voice playback can shift the timing. Check the actual traffic before issuing the condition.

| Elapsed | Transmission |
| --- | --- |
| 03:18 | SkyWest 3375, taxi via Yankee Alpha Alpha one. |
| 04:34 | Swiss 39, taxi via Alpha Foxtrot Charlie. |
| 05:42 | LOT 37, after Swiss 39, continue via Bravo Delta Alpha Yankee Alpha Mike one Mike four. |

“Disregard last transmission” cancels a pending instruction on the issuing frequency. It cannot undo a completed readback. “Cancel takeoff clearance” can also stop a departure on its roll if it has enough runway left. Both cancellations take effect immediately.

To let a pilot approach a junction before waiting, say “United one, at Bravo, give way to United two.” Both routes must reach the named point. You can also append this condition to an initial taxi clearance. The pilot stops short if needed, then continues when the traffic clears. A change to the other aircraft’s plan keeps the limit in place.

In **Practice** with **Tower + Ground**, send United 234 via Yankee Alpha Lima Foxtrot Charlie. Then say “United two thirty-four, passing Hotel, monitor Tower” or select **Monitor tower passing** and choose **H**. Ground retains the flight until Hotel. This option appears on the final departure taxi leg after any crossings. Tower still needs to issue a runway clearance.

On rollout, try “turn left at Echo, contact Ground” after the callsign. The turn must match the exit geometry. When another runway intervenes, include the applicable crossing or hold instruction. “Turn left at Delta, hold short runway two eight left” keeps the aircraft on Tower.

## Pilot readiness

On recorded Ground and combined shifts, a departure can finish pushback while the crew is waiting for final weights. Its strip shows **WAIT**. Ask “United five seventy-three, are you ready to taxi?” or use **Next call** when available. The pilot declines an early taxi instruction, calls once when ready and waits for a fresh clearance. Practice keeps its usual timing.

Try the **Practice** handoff at Hotel described above. Once United 234 is monitoring Tower, ask “United two thirty-four, are you ready for departure?” to check the crew’s current status. To request a later call, say “United two thirty-four, report when ready for departure.” The pilot calls when the flight reaches the runway and the crew has finished its checks. You still control when it enters the runway. A crew still completing checks also calls back after declining an immediate departure.

## Tower conditions

The shift clock drives the light. For a daybreak shift at SFO, select Custom and enter **07:06** for 40 minutes. For night operations, try **22:15**. Press **D** to hide the desk and drag to look across the field.

Choose **Fair**, **Fog**, or **Rain** in setup for simulated wind and visibility. **Rainstorm** uses recorded weather instead. At 14:31, visibility drops from 6 to 2½ miles in light rain. Winds shift from 160° true at 11 knots to 140° true at 13 knots, gusting to 21. The selected conditions change sightlines, light, surface appearance and sound while the traffic and clearance rules stay the same. WebGL renders the full airport. Canvas uses simplified daylight, haze and rain.

In fair weather some SFO arrivals report the [Quiet Bridge Visual to 28R](https://aeronav.faa.gov/d-tpp/2613/00375quietbridge_vis28r.pdf). In fog or rain they report final. When a departure is lined up on an intersecting runway, a clicked landing clearance can include a traffic advisory. These calls describe the game state. They do not change the simulated flight path or check separation for you.

**Airport sounds** controls local engine and weather audio. Toggle it in setup or Quick reference. It works in Text only mode without a microphone or a provider account. Radio speech and push-to-talk lower the background level automatically.

## Talking to pilots

Hold **Space** or the radio button to transmit. The first hold requests microphone access. Speak when **Transmitting** appears and release when done. If you released to grant permission, hold again to speak.

The simulator parses standard clearances locally, including common greetings and sign-offs. A pilot still on Ground can miss a Tower call of “Are you there?” Once on frequency, the pilot can answer that check without a dialogue request. Direct landing and takeoff clearance checks use the simulated clearance and assigned runway.

On Tower and Ground, unfamiliar wording addressed to one pilot can send the final transcript and simulated aircraft state to OpenAI. The model can answer a question, ask for clarification or suggest a standard instruction. The simulator checks the suggestion against the original words, including taxiway and runway order and restrictions, before applying its usual clearance rules.

Pilots listen for a gap before checking in. A departure waiting short of the runway may call again after about 100 seconds of simulation time. An explicit hold silences that reminder. Once the aircraft lines up, its strip shows elapsed time. The pilot waits quietly for takeoff clearance, even during a long gap for intersecting traffic. Pilots can still request an overdue handoff or report runway traffic on short final.

A queued “say again” yields to other pilot responses. If only repeat requests are waiting, you hear the latest one. A pilot whose transmission gets stepped on can retry if the call is still relevant.

Ground check-ins can name the arrival exit or a departure’s current taxiway when the game can locate it. The route requested by a pilot is a proposal. You can assign another available route.

**Pilot errors** is off by default. When enabled, a crew may repeat the wrong parallel runway, report a cut-off call or miss a taxi route or frequency. Reissue the complete instruction by voice or click. The previous clearance stays in effect until a valid instruction is accepted. The game samples 5% of eligible routine calls per aircraft and call type, capped at one such exchange per flight. This is a gameplay setting. It does not estimate real error rates. Replaying the shift preserves the exchange.

Radio tone varies by aircraft, distance and intervening terminal buildings. The browser processes those effects locally. An extra spoken follow-up can use a synthesis request. The simulator chooses the wording from a fixed set, so these calls need no conversational request.

### Radio modes

**Full** plays tower instructions and pilots. **Pilot voices only** skips speech for clicked instructions. Both support push-to-talk. **Text only** disables the mic and all paid requests. The Log shows recent messages, and the debrief includes the complete shift transcript and local radio diagnostics. Leaving the shift clears that transcript from the browser. Repeated, approved phrases can reuse audio held in the current page's memory. Conversational replies are never cached.

### Sharing shift logs

On the hosted game, the checked option above Start automatically sends the developer the same text as **Download full log**. This includes transcribed push-to-talk calls, pilot replies, diagnostics and simulation replay. The archive keeps logs for up to 14 days and contains no microphone audio. Clear the checkbox before starting to keep that shift out of the archive. You can still download your own copy.

See [voice costs and limits](DEVELOPING.md#voice-costs-and-limits) for provider settings and usage.
