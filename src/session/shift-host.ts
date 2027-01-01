import {
  createCrossingTransfer,
  type TransferListener,
} from './crossing-transfer.ts';
import { controllerHint } from './controller-hint.ts';
import {
  applyShiftOptions,
  type ShiftOptions,
} from '../simulation/replay/recording.ts';
import { createPilotErrors } from './pilot-errors.ts';
import { pilotErrorCue } from '../radio/phraseology/pilot-conversation.ts';
import { advanceQuietTime, quietTimeOption } from './quiet-time.ts';
import { createTowerConfirmation } from './tower-confirmation.ts';
import { createFrequencies } from './frequencies.ts';
import type {
  CommandIntent,
  ControlMode,
  Frequency,
  Shift,
  ShiftEvent,
  TransmitOn,
} from '../simulation/types.ts';
import type { createTower } from '../simulation/tower.ts';
import { isGroundDispatch } from '../simulation/ground/dispatch.ts';
import { groundDialogue, pendingInterpretation } from './interpretation.ts';
import { groundAddress } from '../simulation/ground-radio.ts';
import { appendShiftEvent } from '../simulation/events.ts';

export type Seat = Frequency;
type Tower = ReturnType<typeof createTower>;
type Clearance = { id: string; intent: CommandIntent };
export type Input = Clearance | { transcript: string };
type Outcome = Omit<ReturnType<Tower['transmit']>, 'parsed'> & {
  parsed?: ReturnType<Tower['parse']>;
  sequence?: number;
  onTransfer?: (listener: TransferListener) => void;
  resolveInstruction?: (instruction: string, advisories?: string[]) => Outcome;
};
interface Entry {
  actor: string;
  seat: Seat;
  commandId: number;
  sequence: number;
  tick: number;
  operation: string;
  source: 'click' | 'voice' | 'automation';
}

const stepSeconds = 1 / 20;
const inactive = 'The shift is not accepting commands.';

// Only the host advances time. Local displays borrow a read-only view. A
// reconnecting client receives a detached snapshot and a new input channel.
export function createShiftHost(
  tower: Tower,
  mode?: ControlMode,
  waitForReadback?: () => boolean,
  seed?: number,
  options?: ShiftOptions,
) {
  const state = tower.fresh(mode, seed);
  const automaticGround = !mode || mode === 'tower';
  applyShiftOptions(state.recording, options);
  if (
    state.rollingBoard &&
    state.recording.seed !== undefined &&
    (mode === 'ground' || mode === 'combined')
  )
    state.recording.taxiDelays = true;
  const channels = createFrequencies(
    tower,
    state,
    mode ?? 'tower',
    waitForReadback,
  );
  const transfer = createCrossingTransfer(tower, state);
  const pilotErrors = createPilotErrors(tower, state);
  const confirmation = createTowerConfirmation(tower, state);
  const recording = state.recording;
  const history: Entry[] = [];
  const seats = new Map<Seat, { actor: string; lastId: number }>();
  const lastIds = {
    tower: new Map<string, number>(),
    ground: new Map<string, number>(),
  };
  const pendingVoice = new Map<Seat, symbol>();
  let paused = false,
    remaining = 0,
    automatic = 0;
  const playing = () => recording.activated && !paused && !state.finished;

  function takeConfirmation(seat: Seat, input: Input) {
    if (seat !== 'tower') return;
    const answer =
      channels.transmitOn !== 'ground' && 'transcript' in input
        ? confirmation.answer(input.transcript)
        : undefined;
    confirmation.clear();
    return answer;
  }

  function issue(
    input: Clearance,
    seat: Seat,
    source: Entry['source'],
    wait?: boolean,
  ): Outcome {
    if (isGroundDispatch(input.intent) !== (seat === 'ground'))
      return { error: 'This instruction belongs to the other controller.' };
    if (!Object.hasOwn(state.planes, input.id))
      return { error: 'Unknown flight.' };
    return (
      (source !== 'automation' && pilotErrors.ask(input)) || {
        id: input.id,
        ...tower.issue(state, input.id, input.intent, wait),
      }
    );
  }

  function apply(
    input: Input,
    actor: string,
    seat: Seat,
    commandId: number,
    source: Entry['source'],
    interpretation?: ReturnType<Tower['parse']>,
  ): Outcome {
    const before = recording.commands.length;
    const wait = source !== 'automation' && waitForReadback?.();
    const answer = takeConfirmation(seat, input);
    const eventStart = state.events.length;
    let result: Outcome;
    if ('transcript' in input) {
      if (seat === 'ground' && automaticGround)
        return { error: 'Ground is handling taxi automatically.' };
      if (!interpretation)
        appendShiftEvent(
          state,
          'tx',
          'YOU · ' + input.transcript,
          undefined,
          seat,
        );
      const parsed =
        interpretation ??
        answer ??
        (seat === 'ground'
          ? channels.ground(input.transcript)
          : tower.parse(input.transcript, state.planes));
      if (seat === 'tower' && !interpretation) {
        const pending = transfer.offer(input.transcript, parsed, (current) =>
          apply(input, actor, seat, commandId, source, current),
        );
        if (pending) return pending;
      }
      if (seat === 'ground' && parsed?.error)
        return groundFailure(input.transcript, parsed, !!interpretation);
      result =
        pilotErrors.ask(input, parsed) ??
        tower.transmit(state, input.transcript, parsed, wait, seat);
    } else {
      result = issue(input, seat, source, wait);
    }
    if (seat === 'tower')
      confirmation.remember(
        eventStart,
        !interpretation && 'transcript' in input ? input.transcript : '',
        !!wait,
      );
    if (recording.commands.length === before) return result;
    const command = recording.commands[before]!;
    const sequence = history.length + 1;
    history.push({
      actor,
      seat,
      commandId,
      source,
      sequence,
      tick: command.tick,
      operation: command.id,
    });
    return { ...result, sequence };
  }

  function groundFailure(
    text: string,
    parsed: ReturnType<Tower['parse']>,
    proposed: boolean,
  ): Outcome {
    const { id, error } = parsed;
    if (!proposed) {
      const address = groundAddress(
        text.replace(/[?？]+\s*$/, ''),
        state.planes,
        tower.mission,
      );
      if (
        'p' in address &&
        !address.rest &&
        tower.pilotSituation(address.p, 'ground')
      ) {
        const reply = tower.radioCue(state, address.p, 'goAhead', 'reply');
        if (reply) return { id: address.p.id, parsed, text: reply.text };
      }
    }
    if (id && !proposed) {
      const dialogue = groundDialogue(tower, state, id, text);
      if (dialogue) return { id, parsed, dialogue };
      const p = state.planes[id];
      if (
        parsed.clarification &&
        p?.controller === 'ground' &&
        p.manualGround
      ) {
        const reply = tower.radioCue(state, p, parsed.clarification, 'reply');
        if (reply)
          return { id, parsed, error, text: reply.text, pilotRefusal: true };
      }
    }
    if (error) appendShiftEvent(state, 'advisory', error, id, 'ground');
    if (id && proposed)
      tower.radioCue(state, state.planes[id]!, 'again', 'reply');
    return { id, parsed, error };
  }

  function resetTower() {
    confirmation.clear();
    transfer.cancel();
  }
  function connect(seat: Seat, actor: string) {
    if (!actor.trim() || !['tower', 'ground'].includes(seat))
      throw new Error('Invalid controller');
    if (mode === 'ground' && seat === 'tower')
      throw new Error('Tower is simulated.');
    const existing = seats.get(seat);
    if (existing && existing.actor !== actor)
      throw new Error('Seat already occupied');
    const connection = { actor, lastId: lastIds[seat].get(actor) ?? 0 };
    if (seat === 'tower') resetTower();
    seats.set(seat, connection);
    const current = () => seats.get(seat) === connection;
    function submit(commandId: number, tick: number, input: Input): Outcome {
      if (!current()) return { error: 'This seat has been reassigned.' };
      if (!Number.isSafeInteger(commandId) || commandId <= connection.lastId)
        return { error: 'Duplicate or out-of-order command.' };
      connection.lastId = commandId;
      lastIds[seat].set(actor, commandId);
      pendingVoice.delete(seat);
      if (!playing()) return { error: inactive };
      if (tick !== recording.ticks) return { error: 'Stale shift tick.' };
      if (seat === 'tower') transfer.cancel();
      const result = apply(
        input,
        actor,
        seat,
        commandId,
        'transcript' in input ? 'voice' : 'click',
      );
      if (!result.dialogue || !result.id) return result;
      const { transmission } = result.dialogue;
      const check = pendingInterpretation(
        tower,
        state,
        result.id,
        transmission,
        seat,
      );
      const token = Symbol();
      pendingVoice.set(seat, token);
      result.resolveInstruction = (instruction, advisories) => {
        if (!current() || !playing() || pendingVoice.get(seat) !== token)
          return { error: inactive };
        pendingVoice.delete(seat);
        const parsed = check(instruction, advisories);
        if (!parsed) return { error: 'Stale radio reply.' };
        return apply(
          { transcript: transmission },
          actor,
          seat,
          commandId,
          'voice',
          parsed,
        );
      };
      return result;
    }
    let pending: { actor: string } | undefined;
    return {
      submit,
      send: (input: Input) =>
        submit(connection.lastId + 1, recording.ticks, input),
      offer(nextActor: string) {
        if (!current() || !nextActor.trim() || nextActor === actor)
          throw new Error('Invalid seat handoff');
        const offer = { actor: nextActor };
        pending = offer;
        return {
          cancel() {
            if (pending === offer) pending = undefined;
          },
          accept(by: string): ReturnType<typeof connect> {
            if (!current() || pending !== offer || by !== offer.actor)
              throw new Error('This seat handoff is no longer available');
            seats.delete(seat);
            return connect(seat, by);
          },
        };
      },
      disconnect() {
        if (!current()) return;
        seats.delete(seat);
        if (seat === 'tower') resetTower();
        if (seat !== 'ground' || state.finished) return;
        for (const id of Object.keys(state.planes).sort()) {
          if (state.planes[id]?.pushbackHeld)
            apply(
              { id, intent: { action: 'releasePushback' } },
              'system',
              seat,
              ++automatic,
              'automation',
            );
        }
      },
    };
  }

  return {
    connect,
    finishReadback(event: ShiftEvent, delivered = true) {
      if (event.radio === 'groundBlockedTaxi')
        return channels.finishTaxiOffer(event, delivered);
      if (event.radio === 'confirmLineup' || event.exitRefusal?.alternative)
        return confirmation.finish(event, delivered);
      const pending = state.pendingReadbacks?.find(
        ({ reply }) => reply === event,
      );
      if (!pending) return;
      const command = recording.commands[pending.command]!;
      if (command.readbackTick === null) command.readbackTick = recording.ticks;
    },
    view: state as Readonly<Omit<Shift, 'planes'>> & {
      readonly planes: Readonly<
        Record<string, Readonly<Shift['planes'][string]>>
      >;
    },
    mission: tower.mission,
    actionOptions: channels.actionOptions,
    hint: (selected?: string | null) =>
      controllerHint(tower, state, channels, selected),
    taxiTraffic: (id: string) =>
      tower.taxiTraffic(id, Object.values(state.planes)),
    previewTaxi: (id: string, route?: string, hold = false) =>
      tower.previewTaxi(id, route, state.planes[id], hold),
    voiceSeat: (text: string) =>
      confirmation.answer(text) ? ('tower' as const) : channels.forVoice(text),
    activeFlightIds: channels.activeFlightIds,
    transmitsOn: (frequency: Frequency = 'tower') =>
      channels.transmitOn === 'both' || channels.transmitOn === frequency,
    get transmitOn() {
      return channels.transmitOn;
    },
    setTransmitOn(next: TransmitOn) {
      channels.setTransmitOn(next);
      resetTower();
      pendingVoice.clear();
    },
    currentReport(event: ShiftEvent) {
      if (event.repeated) return true;
      if (pilotErrorCue(event.radio)) return pilotErrors.current(event);
      if (event.radio === 'confirmLineup' || event.exitRefusal?.alternative)
        return confirmation.current(event);
      if (event.kind !== 'clearance') return tower.currentReport(state, event);
      return (
        ['cancelTakeoff', 'disregard', 'groundDisregard'].includes(
          event.radio ?? '',
        ) || !!state.pendingReadbacks?.some(({ reply }) => reply === event)
      );
    },
    occupied: (runway: string) => tower.occupied(state, runway),
    preview(text: string) {
      if (!playing()) return;
      const answer = confirmation.answer(text);
      return pilotErrors.preview(
        answer && channels.transmitOn !== 'ground'
          ? tower.previewReadback(state, text, answer)
          : channels.preview(text),
      );
    },
    get tick() {
      return recording.ticks;
    },
    get playing() {
      return playing();
    },
    get started() {
      return recording.activated;
    },
    get paused() {
      return paused;
    },
    get playerCommands() {
      return history.length - automatic;
    },
    snapshot() {
      return structuredClone({
        mode: state.mode,
        tick: recording.ticks,
        paused,
        seats: Object.fromEntries(
          [...seats].map(([seat, { actor }]) => [seat, actor]),
        ),
        sequence: history.length,
        state,
        history,
      });
    },
    start() {
      if (!recording.activated) tower.activate(state);
    },
    endSession() {
      if (!paused || state.finished || !recording.activated) return;
      state.finished = true;
      recording.ended = true;
      paused = false;
    },
    pause(value: boolean) {
      if (value) {
        pendingVoice.clear();
        resetTower();
      }
      if (recording.activated && !state.finished) paused = value;
    },
    get quietTime() {
      return playing() && !transfer.pending
        ? quietTimeOption(tower, state)
        : undefined;
    },
    advanceQuietTime(option: 'next' | 'finish') {
      if (
        !playing() ||
        transfer.pending ||
        quietTimeOption(tower, state) !== option
      )
        return false;
      pendingVoice.clear();
      resetTower();
      return advanceQuietTime(tower, state, stepSeconds, option);
    },
    advance(seconds: number) {
      if (!playing() || !Number.isFinite(seconds) || seconds <= 0) return;
      // Subtracting 50 ms per tick loses the midnight tick on a full-day advance.
      const elapsed = remaining + seconds;
      const steps = Math.floor((elapsed + 1e-10) / stepSeconds);
      remaining = elapsed - steps * stepSeconds;
      for (let i = 0; i < steps && !state.finished; i++) {
        tower.step(state, stepSeconds);
        transfer.check();
      }
    },
  };
}

export type ShiftHost = ReturnType<typeof createShiftHost>;
