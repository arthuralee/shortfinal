import type { RadioEnv } from './env.ts';

export type RadioKind = 'transcription' | 'synthesis' | 'dialogue';
type RadioDenial =
  'radio_budget_exhausted' | 'radio_busy' | 'radio_budget_unavailable';
type RadioReservation =
  { release: () => Promise<void> } | { code: RadioDenial };
type RadioLimits = { player: number; global: number; concurrent: number };
type Usage = { player: number; global: number; concurrent: number };

export const radioDayMs = 86_400_000;
export const radioLeaseMs = 60_000;
export const radioPlayerHash = /^[a-f0-9]{64}$/;
export const radioLeaseId = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function readLimit(value: string | undefined, fallback: number) {
  const configured = value?.trim();
  if (!configured) return fallback;
  return /^\d+$/.test(configured) ? Number(configured) : NaN;
}

export function radioLimits(env: RadioEnv) {
  const limits: RadioLimits = {
    player: readLimit(env.RADIO_PLAYER_DAILY_LIMIT, 1500),
    global: readLimit(env.RADIO_GLOBAL_DAILY_LIMIT, 15000),
    concurrent: readLimit(env.RADIO_PLAYER_CONCURRENCY, 3),
  };
  return Object.values(limits).every(Number.isSafeInteger) ? limits : null;
}

export function radioDenial(limits: RadioLimits | null, usage: Usage) {
  if (!limits) return 'radio_budget_unavailable';
  if (
    usage.player >= limits.player ||
    usage.global >= limits.global ||
    limits.concurrent === 0
  )
    return 'radio_budget_exhausted';
  if (usage.concurrent >= limits.concurrent) return 'radio_busy';
}

function localBudget() {
  const calls = new Map<string, number>();
  const leases = new Map<string, { player: string; expires: number }>();
  let day = -1;
  let global = 0;
  return (player: string, limits: RadioLimits): RadioReservation => {
    const now = Date.now();
    const today = Math.floor(now / radioDayMs);
    if (today !== day) {
      day = today;
      global = 0;
      calls.clear();
    }
    let concurrent = 0;
    for (const [id, lease] of leases) {
      if (lease.expires <= now) leases.delete(id);
      else if (lease.player === player) concurrent++;
    }
    const playerCalls = calls.get(player) ?? 0;
    const code = radioDenial(limits, {
      player: playerCalls,
      global,
      concurrent,
    });
    if (code) return { code };

    const id = crypto.randomUUID();
    leases.set(id, { player, expires: now + radioLeaseMs });
    calls.set(player, playerCalls + 1);
    global++;
    return {
      async release() {
        leases.delete(id);
      },
    };
  };
}

const reserveLocally = localBudget();

export async function reserveRadio(
  env: RadioEnv,
  playerHash: string,
  _kind: RadioKind,
): Promise<RadioReservation> {
  const limits = radioLimits(env);
  if (!limits || !radioPlayerHash.test(playerHash))
    return { code: 'radio_budget_unavailable' };
  const code = radioDenial(limits, { player: 0, global: 0, concurrent: 0 });
  if (code) return { code };

  if (!env.RADIO_BUDGET) {
    if (env.radioBudgetRequired) return { code: 'radio_budget_unavailable' };
    return reserveLocally(playerHash, limits);
  }

  try {
    const budget = env.RADIO_BUDGET.getByName('short-final-radio');
    const send = async (operation: string, body: string) =>
      budget.fetch(
        new Request('https://radio-budget.internal/' + operation, {
          method: 'POST',
          body,
        }),
      );
    const response = await send('reserve', playerHash);
    const result = await response.text();
    if (result === 'radio_budget_exhausted' || result === 'radio_busy')
      return { code: result };
    if (!response.ok || !radioLeaseId.test(result))
      return { code: 'radio_budget_unavailable' };

    let releasing: Promise<void> | undefined;
    return {
      release() {
        if (!releasing) {
          releasing = send('release', result).then(
            () => {},
            () => {},
          );
          env.waitForRadioRelease?.(releasing);
        }
        return releasing;
      },
    };
  } catch {
    return { code: 'radio_budget_unavailable' };
  }
}
