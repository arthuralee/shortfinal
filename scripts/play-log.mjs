import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { session } from '../src/session/registry.ts';
import { replayShift } from '../src/simulation/replay/recording.ts';
import { missionVersions } from '../src/ui/shift-log.ts';

export function seconds(value) {
  if (!/^\d+:[0-5]\d$/.test(value))
    throw Error(
      'Expected elapsed MM:SS, including total minutes after midnight',
    );
  const [minutes, seconds] = value.split(':').map(Number);
  const total = minutes * 60 + seconds;
  if (!Number.isSafeInteger(total)) throw Error('Invalid elapsed time');
  return total;
}
function readSection(lines, title) {
  const at = lines.lastIndexOf(title + ' (JSON)');
  if (at < 0) return;
  try {
    return JSON.parse(lines[at + 1]);
  } catch {
    throw Error('Invalid ' + title + ' JSON');
  }
}

export function parseLog(text) {
  const lines = text.trimEnd().split(/\r?\n/);
  const recording = readSection(lines, 'Simulation replay');
  const radio = readSection(lines, 'Radio diagnostics');
  const rows = [];
  for (const line of lines) {
    const m = /^(\d+:[0-5]\d) (?:\[(\w+)\] )?(.+?) · (.+)$/.exec(line);
    if (m)
      rows.push({
        at: seconds(m[1]),
        frequency: m[2],
        speaker: m[3],
        text: m[4],
      });
  }
  if (!recording && !rows.length)
    throw Error('No shift recording or timestamped transcript');
  const header = lines[0]?.startsWith('Short Final · ')
    ? lines.slice(0, 9)
    : [];
  return { rows, recording, radio, header };
}

export function analyze({ rows, radio }) {
  const findings = [];
  const recent = new Map();
  for (const { at, frequency, speaker, text } of rows) {
    if (/^You(?: \([^)]+\))?$/.test(speaker)) {
      const key =
        (frequency ?? '') +
        ':' +
        text
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
      if (at - (recent.get(key) ?? -Infinity) <= 45)
        findings.push({ at, frequency, issue: 'Repeated transmission' });
      recent.set(key, at);
    } else if (
      /\b(say again|unable|confirm|ambiguous|no transmission heard|full callsign)\b/i.test(
        text,
      )
    ) {
      findings.push({
        at,
        frequency,
        issue: 'Clarification or refusal',
        speaker,
      });
    }
  }
  for (const t of radio?.turns ?? []) {
    if (t.capture === 'failed' || t.outcome?.endsWith('_rejected'))
      findings.push({
        at: t.at,
        id: t.id,
        issue: t.outcome ?? 'Capture failed',
        reason: t.captureReason,
      });
  }
  const deliveries = [
    ...(radio?.deliveryIssues ?? []),
    ...(radio?.turns ?? []).flatMap((t) => t.deliveries ?? []),
  ];
  for (const d of deliveries) {
    const issue = d.retries
      ? 'Retried call'
      : !d.heard && !['text', 'completed'].includes(d.state)
        ? 'Unheard or pending call'
        : undefined;
    if (issue)
      findings.push({
        at: d.at,
        id: d.id,
        issue,
        reason: d.reason,
        retries: d.retries,
      });
    if (d.timing?.totalMs > 2000)
      findings.push({
        at: d.at,
        id: d.id,
        issue: 'Radio delay over 2 seconds',
        ms: d.timing.totalMs,
      });
  }
  return findings.sort((a, b) => a.at - b.at);
}

// Integer ticks need not be 50 ms in debug recordings. Convert each run once.
export function timeline(log) {
  if (
    !Number.isSafeInteger(log?.ticks) ||
    log.ticks < 0 ||
    typeof log.mode !== 'string' ||
    !Array.isArray(log.cadence) ||
    !Array.isArray(log.commands)
  )
    throw Error('Invalid recording');
  let elapsed = 0;
  const spans = log.cadence.map(({ tick, dt }, index) => {
    const end = log.cadence[index + 1]?.tick ?? log.ticks;
    if (
      !Number.isSafeInteger(tick) ||
      tick < 0 ||
      (!index && tick !== 0) ||
      end <= tick ||
      end > log.ticks ||
      !Number.isFinite(dt) ||
      dt <= 0
    )
      throw Error('Invalid cadence');
    const start = elapsed;
    elapsed += (end - tick) * dt;
    return { start, tick, dt, end };
  });
  if (!Number.isFinite(elapsed) || (!spans.length && log.ticks))
    throw Error('Missing or invalid cadence');
  function tickAt(time) {
    if (time === undefined) return log.ticks;
    if (time < 0 || !Number.isFinite(time) || time > elapsed + 1e-7)
      throw Error('Time outside this recording');
    const span = spans.findLast((s) => s.start <= time);
    return span
      ? Math.min(
          span.end,
          span.tick + Math.floor((time - span.start) / span.dt + 1e-7),
        )
      : 0;
  }
  const timeAt = (tick) => {
    const span = spans.findLast((s) => s.tick <= tick);
    return span ? span.start + (tick - span.tick) * span.dt : 0;
  };
  return { tickAt, timeAt };
}

export function inspectReplay(log, until) {
  const { recording, header } = log;
  if (!recording)
    throw Error(
      'No simulation recording. A transcript alone cannot reproduce movement.',
    );
  const { tickAt, timeAt } = timeline(recording);
  const tick = tickAt(until);
  const tower = session(recording.mode);
  const warnings = [];
  for (const fingerprint of missionVersions(tower.mission)) {
    if (!header.includes(fingerprint))
      warnings.push(fingerprint.split(' · ')[0] + ' differs or is unavailable');
  }
  const revision = header
    .find((line) => line.startsWith('Revision '))
    ?.slice(9);
  let local;
  try {
    local = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {}
  if (!revision || revision !== local)
    warnings.push(
      'Different or unknown revision. Reproduction uses local rules.',
    );
  const issues = [];
  const idle = new Map();
  let sample = 0;
  const state = replayShift(
    {
      ...tower,
      step(s, dt) {
        tower.step(s, dt);
        if (s.t < sample) return;
        sample = s.t + 5;
        for (const [id, track] of idle)
          if (s.planes[id]?.phase !== track.phase) idle.delete(id);
        for (const p of Object.values(s.planes)) {
          if (
            ![
              'taxi',
              'taxiIn',
              'crossing',
              'exiting',
              'turning',
              'pushing',
            ].includes(p.phase) ||
            p.taxiHeld ||
            p.groundRequest ||
            p.taxiwayHold
          ) {
            idle.delete(p.id);
            continue;
          }
          const last = idle.get(p.id);
          if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 3)
            idle.set(p.id, { x: p.x, z: p.z, phase: p.phase, since: s.t });
          else if (!last.reported && s.t - last.since >= 90) {
            issues.push({
              at: last.since,
              id: p.id,
              issue: 'Stationary for 90 seconds during ' + p.phase,
              blockedBy: p.taxiObstruction?.traffic,
            });
            last.reported = true;
          }
        }
      },
    },
    recording,
    tick,
  );
  for (const { command } of state.pendingReadbacks ?? []) {
    const c = recording.commands[command];
    if (
      c.readbackTick !== undefined &&
      (c.readbackTick === null || c.readbackTick > tick) &&
      timeAt(tick) - timeAt(c.tick) > 15
    )
      issues.push({
        at: timeAt(c.tick),
        id: c.id,
        issue: 'Readback pending over 15 simulation seconds',
      });
  }
  return {
    warnings,
    tick,
    at: state.t,
    moved: state.moved,
    conflicts: state.conflicts,
    issues,
    aircraft: Object.values(state.planes).map(
      ({
        id,
        phase,
        x,
        y,
        z,
        controller,
        clear,
        taxiRoute,
        groundRequest,
        holdShortRunway,
      }) => ({
        id,
        phase,
        x,
        y,
        z,
        controller,
        clear,
        taxiRoute,
        groundRequest,
        holdShortRunway,
      }),
    ),
  };
}

function main() {
  const {
    values,
    positionals: [action, file, ...rest],
  } = parseArgs({
    allowPositionals: true,
    options: { until: { type: 'string' }, context: { type: 'boolean' } },
  });
  if (!file || rest.length || !['analyze', 'replay'].includes(action))
    throw Error('Expected analyze|replay FILE [--until MM:SS] [--context]');
  const log = parseLog(readFileSync(file, 'utf8'));
  const until = values.until === undefined ? undefined : seconds(values.until);
  const replay = action === 'replay';
  const result = {
    session: log.header[0],
    playbackMs: log.radio?.keyUpToPlaybackMs,
  };
  if (!replay)
    result.findings = analyze(log).filter(
      (f) => until === undefined || f.at <= until,
    );
  if (replay || log.recording) {
    try {
      const snapshot = inspectReplay(log, until);
      if (!replay) delete snapshot.aircraft;
      result.replay = snapshot;
    } catch (e) {
      if (replay) throw e;
      result.replayError = e.message;
    }
  }
  if (values.context) {
    if (until === undefined)
      throw Error('Supply --until MM:SS for a local transcript excerpt');
    result.context = log.rows.filter((r) => Math.abs(r.at - until) <= 20);
  }
  console.log(JSON.stringify(result, null, 2));
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
