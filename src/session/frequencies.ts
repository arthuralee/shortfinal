import { createTaxiApprovals } from './blocked-taxi-approval.ts';
import { commandAuthorityError } from '../simulation/commands/authority.ts';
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
import { groundAddress, parseGround } from '../simulation/ground-radio.ts';

type Tower = ReturnType<typeof createTower>;

export const frequencyOf = (intent: CommandIntent): Frequency =>
  isGroundDispatch(intent) ? 'ground' : 'tower';

export function createFrequencies(
  tower: Tower,
  state: Shift,
  mode: ControlMode,
  waitForReadback?: () => boolean,
) {
  let transmitOn: TransmitOn = mode === 'combined' ? 'both' : mode;
  const approvals = createTaxiApprovals(tower, state, waitForReadback);
  const ground = (text: string) =>
    approvals.answer(text) ??
    parseGround(text, state.planes, tower.mission, (p) =>
      tower.actionOptions(p, state),
    );
  function forVoice(text: string): Frequency {
    if (transmitOn !== 'both') return transmitOn;
    // Both keys both transmitters. Exactly one seat can act on the call.
    const { city, code } = tower.mission.airport;
    // Identify the receiver without requiring an executable Ground command.
    // Each seat still validates the original transmission, including questions.
    const address = groundAddress(
      normalizeTowerAddress(text, state.planes, [city, code]).replace(
        /[?？]/g,
        ' ',
      ),
      state.planes,
      tower.mission,
    );
    if ('p' in address)
      return address.p.controller === 'tower' ? 'tower' : 'ground';
    const id = tower.addressedPilot(text, state.planes);
    return id && state.planes[id].controller === 'tower' ? 'tower' : 'ground';
  }
  function actionOptions(p: Aircraft) {
    const options = tower.actionOptions(p, state);
    if (transmitOn === 'both') return options;
    return options.filter((intent) => frequencyOf(intent) === transmitOn);
  }
  function onFrequency(p: Aircraft) {
    if (p.phase === 'parked' || p.phase === 'departed') return false;
    if (p.controller !== 'ground' && p.controller !== 'tower') return false;
    // Automated Ground retains the taxi route while the pilot asks Tower to cross.
    const frequency =
      p.controller === 'ground' && !commandAuthorityError(p, 'cross')
        ? 'tower'
        : p.controller;
    return transmitOn === 'both' || transmitOn === frequency;
  }
  return {
    activeFlightIds: () =>
      Object.values(state.planes)
        .filter(onFrequency)
        .map((p) => p.id),
    finishTaxiOffer: approvals.finish,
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
