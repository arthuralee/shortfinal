import { normalizeTowerAddress } from '../radio/phraseology/tower-clearance.ts';
import type { createTower } from '../simulation/tower.ts';
import type {
  Aircraft,
  CommandIntent,
  ControlMode,
  Frequency,
  Shift,
  TransmitOn,
} from '../simulation/types.ts';
import { isGroundDispatch } from '../simulation/ground/dispatch.ts';
import { parseGround } from '../simulation/ground-radio.ts';

type Tower = ReturnType<typeof createTower>;

export const frequencyOf = (intent: CommandIntent): Frequency =>
  isGroundDispatch(intent) ? 'ground' : 'tower';

export function createFrequencies(
  tower: Tower,
  state: Shift,
  mode: ControlMode,
) {
  let transmitOn: TransmitOn = mode === 'combined' ? 'both' : mode;
  const ground = (text: string) =>
    parseGround(text, state.planes, tower.mission, tower.actionOptions);
  function forVoice(text: string): Frequency {
    if (transmitOn !== 'both') return transmitOn;
    // Both keys both transmitters. Exactly one seat can act on the call.
    const { city, code } = tower.mission.airport;
    const parsed = ground(
      normalizeTowerAddress(text, state.planes, [city, code]),
    );
    const p = parsed.id && state.planes[parsed.id];
    if (!p) return 'ground';
    return p.controller === 'tower' ? 'tower' : 'ground';
  }
  function actionOptions(p: Aircraft) {
    const options = tower.actionOptions(p);
    if (transmitOn === 'both') return options;
    return options.filter((intent) => frequencyOf(intent) === transmitOn);
  }
  return {
    ground,
    forVoice,
    actionOptions,
    get transmitOn() {
      return transmitOn;
    },
    setTransmitOn(next: TransmitOn) {
      if (mode !== 'combined' || !['ground', 'tower', 'both'].includes(next))
        throw new Error(
          'Both positions must be staffed to change transmitters.',
        );
      transmitOn = next;
    },
    preview(text: string) {
      const parsed = forVoice(text) === 'ground' ? ground(text) : undefined;
      return tower.previewReadback(state, text, parsed);
    },
  };
}
