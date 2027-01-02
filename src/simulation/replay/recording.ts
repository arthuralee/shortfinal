import { applyPilotExchange } from '../commands/pilot-conversation.ts';
import type { createTower } from '../tower.ts';
import type {
  CommandIntent,
  ControlMode,
  Shift,
  ShiftEvent,
} from '../types.ts';

export interface Recording {
  seed?: number;
  weather?: import('../../environment/conditions.ts').Weather;
  pilotErrors?: boolean;
  // Older seeded shifts always requested taxi at the end of pushback.
  taxiDelays?: true;
  controlMode?: ControlMode;
  mode: string;
  activated: boolean;
  ended?: true;
  ticks: number;
  cadence: { tick: number; dt: number }[];
  // A pilot can promise a later call without accepting a clearance.
  readyPromises?: { tick: number; id: string }[];
  pilotExchanges?: {
    tick: number;
    afterCommands: number;
    afterReadyPromises: number;
    event: ShiftEvent;
  }[];
  commands: {
    tick: number;
    id: string;
    intent: CommandIntent;
    // Omitted for immediate commands, null until the pilot's radio turn ends.
    readbackTick?: number | null;
  }[];
}

export type ShiftOptions = Pick<
  Recording,
  'weather' | 'pilotErrors' | 'taxiDelays'
>;
export function applyShiftOptions(log: Recording, options?: ShiftOptions) {
  if (options?.taxiDelays) log.taxiDelays = true;
  if (options?.weather) log.weather = options.weather;
  if (options?.pilotErrors !== undefined) log.pilotErrors = options.pilotErrors;
}

export function newRecording(mode: string): Recording {
  return { mode, activated: false, ticks: 0, cadence: [], commands: [] };
}

export function recordStep(log: Recording, dt: number) {
  // The game runs at 20 Hz. Debug tools also take fractional final steps.
  if (log.cadence.at(-1)?.dt !== dt) log.cadence.push({ tick: log.ticks, dt });
  log.ticks++;
}

// Reconstruct physical state and simulation events with the same mission and rules.
export function replayShift(
  tower: Pick<
    ReturnType<typeof createTower>,
    'mission' | 'fresh' | 'activate' | 'execute' | 'step' | 'radioCue'
  >,
  log: Recording,
  throughTick = log.ticks,
): Shift {
  if (tower.mission.id !== log.mode) throw new Error('Replay mission mismatch');
  if (
    !Number.isSafeInteger(throughTick) ||
    throughTick < 0 ||
    throughTick > log.ticks
  )
    throw new Error('Invalid replay tick');
  const s = tower.fresh(log.controlMode, log.seed);
  applyShiftOptions(s.recording, log);
  if (log.activated) tower.activate(s);
  let command = 0;
  let promise = 0;
  let exchange = 0;
  let cadence = 0;
  for (let tick = 0; tick <= throughTick; tick++) {
    function readinessPromises(until: number) {
      while (promise < until && log.readyPromises?.[promise]?.tick === tick) {
        const { id } = log.readyPromises[promise++];
        const p = s.planes[id];
        if (p?.readyAt === undefined || p.willCallReady)
          throw new Error('Unexpected readiness call for ' + id);
        tower.radioCue(s, p, 'needTime', 'reply', 'finishing-checks');
      }
    }
    function exchanges() {
      while (
        log.pilotExchanges?.[exchange]?.tick === tick &&
        log.pilotExchanges[exchange].afterCommands === command
      ) {
        const { event, afterReadyPromises } = log.pilotExchanges[exchange++];
        readinessPromises(afterReadyPromises);
        applyPilotExchange(s, structuredClone(event));
      }
    }
    exchanges();
    while (log.commands[command]?.tick === tick) {
      const { id, intent, readbackTick } = log.commands[command++];
      const result = tower.execute(s, id, intent, readbackTick);
      if (result.error)
        throw new Error(
          `Replay diverged at tick ${tick} for ${id}: ${result.error}`,
        );
      exchanges();
    }
    readinessPromises(Infinity);
    if (tick === throughTick) break;
    if (log.cadence[cadence + 1]?.tick === tick) cadence++;
    const interval = log.cadence[cadence];
    if (
      s.finished ||
      !interval ||
      interval.tick > tick ||
      !Number.isFinite(interval.dt) ||
      interval.dt <= 0
    )
      throw new Error(`Invalid replay step at tick ${tick}`);
    tower.step(s, interval.dt);
  }
  if (throughTick !== log.ticks) return s;
  if (command !== log.commands.length)
    throw new Error('Unconsumed replay commands');
  if (exchange !== (log.pilotExchanges?.length ?? 0))
    throw new Error('Unconsumed replay pilot exchanges');
  if (log.ended) {
    s.finished = true;
    s.recording.ended = true;
  }
  return s;
}
