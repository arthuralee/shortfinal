import { missions } from '../scenarios/missions.ts';
import { scheduleTime, scheduleWindowId } from '../scenarios/scenario.ts';
import { session } from '../session/registry.ts';
import type { Aircraft, Shift } from '../simulation/types.ts';
import { towerInstruction } from '../radio/phraseology/controller-radio.ts';
import { sayCall } from '../radio/phraseology/radio-performance.ts';
import {
  createTowerRadio,
  readbackCue,
  requestReadback,
} from '../radio/realtime.ts';
import type { RadioCue } from '../radio/types.ts';
import { $, element, setFacts } from './dom.ts';

const api = '/api/radio';
const showPhase = (phase: string) => phase.replace(/([a-z])([A-Z])/g, '$1 $2');
const callsign = (p: Aircraft) => p.callsign ?? p.id;
const phase = (p: Aircraft) =>
  showPhase(p.phase) + (p.clear ? ' · ' + p.clear : '');

export function createRadioTests() {
  const scenario = $<HTMLSelectElement>('radio-test-scenario');
  const aircraft = $<HTMLSelectElement>('radio-test-aircraft');
  const input = $<HTMLTextAreaElement>('radio-test-text');
  const record = $<HTMLButtonElement>('radio-test-record');
  const includeAudio = $<HTMLInputElement>('radio-test-audio');
  const verdict = $('radio-test-verdict');
  const detail = $('radio-test-detail');
  const replies = $('radio-test-replies');
  const result = $('radio-test-result');
  const apply = $<HTMLButtonElement>('radio-test-apply');
  const micStatus = $('radio-test-mic-status');
  let tower: ReturnType<typeof session>;
  let state: Shift;
  let preview: Shift | undefined;
  let pending: AbortController | undefined;
  let visible = false;
  let voiceEnabled = false;
  let micCapable = false;
  let micState = 'idle';
  const audioUrls: string[] = [];

  scenario.replaceChildren(
    ...[...missions.values()].flatMap((mission) => {
      const presets = mission.recordedSchedule?.presets;
      return presets?.length
        ? presets.map(
            ({ label, start, minutes }) =>
              new Option(
                `${mission.airport.code} · ${label} (${scheduleTime(start)})`,
                scheduleWindowId(mission.id, start, minutes),
              ),
          )
        : [new Option(mission.title, mission.id)];
    }),
  );
  // Start with the first bounded practice scenario when available.
  scenario.value =
    [...missions.values()].find((m) => !m.recordedSchedule)?.id ??
    scenario.value;

  const inspect = () => state.planes[aircraft.value];
  function renderAircraft() {
    const p = inspect();
    $('radio-test-insert').toggleAttribute('disabled', !p);
    $('radio-test-example').toggleAttribute('disabled', !p);
    setFacts(
      'radio-test-aircraft-facts',
      p
        ? [
            ['Runway', p.rwy],
            ['State', phase(p)],
            ['Frequency', p.controller ?? '—'],
            ...(p.holdShortRunway
              ? [['Holding short', p.holdShortRunway]]
              : []),
          ]
        : [],
    );
  }

  function refresh() {
    setFacts('radio-test-clock', [
      [
        'Local time',
        scheduleTime(Math.floor((state.clockStart + state.t) / 60) % 1440),
      ],
      ['Elapsed', Math.floor(state.t) + ' s'],
      ...(state.finished ? [['Shift', 'Complete']] : []),
    ]);
    for (const button of [
      'radio-test-preview',
      'radio-test-advance',
      'radio-test-skip',
    ])
      $(button).toggleAttribute('disabled', state.finished);
    const previous = aircraft.value;
    const planes = Object.values(state.planes).filter(
      (p) => !['departed', 'parked'].includes(p.phase),
    );
    aircraft.replaceChildren(
      ...(planes.length
        ? planes.map((p) => new Option(callsign(p) + ' · ' + p.rwy, p.id))
        : [new Option('No active aircraft', '')]),
    );
    if (planes.some((p) => p.id === previous)) aircraft.value = previous;
    renderAircraft();
  }

  function clearPreview() {
    pending?.abort();
    pending = undefined;
    preview = undefined;
    apply.hidden = true;
    result.hidden = true;
    for (const audio of replies.querySelectorAll('audio')) audio.pause();
    replies.replaceChildren();
    for (const url of audioUrls.splice(0)) URL.revokeObjectURL(url);
  }

  function example() {
    const p = inspect();
    if (!p) return;
    const action = tower.available(p)[0] ?? (p.arrival ? 'land' : 'lineup');
    const instruction = towerInstruction(p, action, tower.mission.airport);
    input.value =
      sayCall(callsign(p)) + ', ' + (instruction ?? 'are you there?');
    clearPreview();
  }

  function reset() {
    clearPreview();
    radio?.disarm();
    micState = 'idle';
    renderMic();
    tower = session(scenario.value);
    state = tower.fresh();
    advance(0.05);
    if (!input.value.trim()) example();
  }

  function advance(seconds: number) {
    clearPreview();
    const end = state.t + seconds;
    while (!state.finished && end - state.t > 1e-7)
      tower.step(state, Math.min(0.05, end - state.t));
    state.events.length = 0;
    refresh();
  }

  function renderMic(message?: string) {
    record.textContent =
      {
        listening: 'Stop recording',
        processing: 'Transcribing…',
        arming: 'Enabling mic…',
      }[micState] ?? 'Record voice';
    record.disabled =
      !micCapable || ['processing', 'arming'].includes(micState);
    micStatus.textContent =
      message ??
      (micState === 'listening'
        ? 'Recording your transmission.'
        : micState === 'processing'
          ? 'Transcribing your recording.'
          : !voiceEnabled
            ? 'Voice services are unavailable. You can type a transmission.'
            : !micCapable
              ? 'This browser cannot record a microphone.'
              : '');
  }

  let radio: ReturnType<typeof createTowerRadio> | undefined;
  function show() {
    visible = true;
    if (radio) return;
    radio = createTowerRadio({
      api,
      onAvailability(enabled, capable) {
        voiceEnabled = enabled;
        micCapable = enabled && capable;
        includeAudio.disabled = !enabled;
        renderMic();
      },
      onMicState(value) {
        if (value === 'arming') {
          micState = 'arming';
          renderMic();
        }
      },
      onStatus(value, message) {
        micState = value;
        renderMic(message);
      },
      onTranscript(text) {
        if (!visible) return;
        input.value = text;
        clearPreview();
        input.focus();
        renderMic('Transcript ready. Edit it or preview the transmission.');
      },
    });
    reset();
    renderMic('Checking voice services…');
  }

  function addReply(text: string, speaker: string) {
    const row = element('div', null, 'radio-test-reply');
    row.append(element('strong', speaker));
    if (text) row.append(element('p', text));
    replies.append(row);
    return row;
  }

  async function loadReply(
    cue: RadioCue,
    row: HTMLElement,
    signal: AbortSignal,
  ) {
    const status = element(
      'p',
      cue.dialogue ? 'Generating reply…' : 'Preparing audio…',
      'subtle',
    );
    row.append(status);
    try {
      const sound = await requestReadback(
        cue,
        AbortSignal.any([
          signal,
          AbortSignal.timeout(cue.dialogue ? 14500 : 9500),
        ]),
        api,
      );
      if (signal.aborted) return;
      if (sound.instruction)
        row.append(
          element(
            'p',
            'Proposed instruction (not executed) · ' + sound.instruction,
          ),
        );
      if (sound.replyText) row.append(element('p', sound.replyText));
      status.textContent = sound.failure
        ? 'Radio service error (' + sound.failure + ').'
        : '';
      if (!sound.failure && sound.wav && sound.wav.byteLength > 44) {
        const audio = element('audio');
        audio.controls = true;
        audio.preload = 'none';
        audio.setAttribute('aria-label', 'Pilot reply audio');
        audio.src = URL.createObjectURL(
          new Blob([sound.wav], { type: 'audio/wav' }),
        );
        audioUrls.push(audio.src);
        row.append(audio);
      }
    } catch {
      if (!signal.aborted)
        status.textContent = 'The radio service did not return a reply.';
    } finally {
      if (!status.textContent) status.remove();
    }
  }

  $('radio-test-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || state.finished) return;
    clearPreview();
    pending = new AbortController();
    const signal = pending.signal;
    const next: Shift = structuredClone({ ...state, events: [] });
    const outcome = tower.transmit(next, text);
    const before = outcome.id ? state.planes[outcome.id] : undefined;
    const after = outcome.id ? next.planes[outcome.id] : undefined;
    const speaker = before ? callsign(before) : 'Pilot';
    const accepted = !outcome.error && !outcome.dialogue;
    const readbacks = next.events.filter((e) => e.radio);
    const instruction = matchedInstruction();
    function matchedInstruction() {
      return outcome.parsed.actions
        ? outcome.parsed.actions
            .map(({ action, runway, exit }) =>
              [showPhase(action), runway && 'runway ' + runway, exit]
                .filter(Boolean)
                .join(' '),
            )
            .join(' → ')
        : before && outcome.parsed.action
          ? towerInstruction(
              before,
              outcome.parsed.action,
              tower.mission.airport,
            )
          : undefined;
    }
    showVerdict();
    function showVerdict() {
      result.hidden = false;
      verdict.dataset.result = outcome.dialogue
        ? 'dialogue'
        : accepted
          ? 'accepted'
          : 'rejected';
      verdict.textContent = outcome.dialogue
        ? 'Pilot conversation'
        : accepted
          ? 'Clearance accepted'
          : 'Clearance rejected';
      detail.textContent =
        outcome.error ??
        (readbacks.length ? undefined : outcome.text) ??
        (outcome.dialogue
          ? 'No aircraft movement. The pilot can answer on this frequency.'
          : '');
      setFacts(
        'radio-test-facts',
        before
          ? [
              ['Addressed aircraft', speaker],
              ['Current state', phase(before)],
              ...(instruction ? [['Matched instruction', instruction]] : []),
              ...(accepted && after && phase(after) !== phase(before)
                ? [['After applying', phase(after)]]
                : []),
            ]
          : [],
      );
    }
    for (const cue of readbacks) {
      const row = addReply(cue.text, speaker);
      if (includeAudio.checked)
        void loadReply(readbackCue(state.mode, cue), row, signal);
    }
    if (outcome.dialogue && outcome.id) {
      const row = addReply('', speaker);
      if (voiceEnabled)
        void loadReply(
          {
            scenario: state.mode,
            id: outcome.id,
            dialogue: { ...outcome.dialogue, textOnly: !includeAudio.checked },
          },
          row,
          signal,
        );
      else
        row.append(
          element('p', 'The voice service is required to generate a reply.'),
        );
    } else if (!readbacks.length) {
      replies.append(element('p', 'No pilot transmission.', 'subtle'));
    }
    if (accepted) {
      preview = next;
      apply.hidden = false;
    }
  });

  apply.addEventListener('click', () => {
    if (!preview) return;
    state = preview;
    state.events.length = 0;
    preview = undefined;
    apply.hidden = true;
    verdict.textContent = 'Applied to test shift';
    refresh();
  });
  record.addEventListener('click', async () => {
    if (!radio) return;
    if (micState === 'listening') {
      radio.stop();
      return;
    }
    clearPreview();
    if (!radio.armed) await radio.arm();
    if (visible && radio.armed) radio.start(false, state.mode);
  });
  scenario.addEventListener('change', reset);
  aircraft.addEventListener('change', renderAircraft);
  input.addEventListener('input', clearPreview);
  $('radio-test-insert').addEventListener('click', () => {
    if (!inspect()) return;
    input.setRangeText(
      sayCall(callsign(inspect())) + ', ',
      input.selectionStart,
      input.selectionEnd,
      'end',
    );
    input.focus();
    clearPreview();
  });
  $('radio-test-example').addEventListener('click', example);
  $('radio-test-advance').addEventListener('click', () => advance(30));
  $('radio-test-skip').addEventListener('click', () => advance(120));
  $('radio-test-reset').addEventListener('click', reset);
  return {
    show,
    hide() {
      visible = false;
      radio?.disarm();
      micState = 'idle';
      clearPreview();
      renderMic();
    },
  };
}
