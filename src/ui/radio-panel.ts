import { byId as $, requiredElement } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';

import type { ShiftEvent } from '../simulation/types.ts';
import type {
  RadioMode,
  RadioDeliveryOptions,
  RadioCue,
  ReadbackTiming,
  PilotDialogue,
} from '../radio/types.ts';
import { createRadioStats } from '../radio/scheduling/stats.ts';
import { sceneryFor } from '../render/scenery.ts';
import { reception } from '../radio/playback/reception.ts';
import { radioPriority } from '../radio/scheduling/priority.ts';
import { createTowerRadio, readbackCue } from '../radio/realtime.ts';
import { radioDebrief } from './radio-debrief.ts';
import { createRadioLog } from './radio-log.ts';

export function bindRadio(
  current: () => ShiftHost | undefined,
  transmit: (text: string) => void,
  refresh: () => void,
) {
  function host() {
    const active = current();
    if (!active) throw new Error('Radio outside a shift');
    return active;
  }
  const log = createRadioLog(host, () => stats.export());
  const selector = $<HTMLSelectElement>('radio-frequency');
  function tune() {
    const {
      view,
      mission: { airport },
      transmitOn,
    } = host();
    const combined = view.controlMode === 'combined';
    $('frequency-control').hidden = !combined;
    selector.value = transmitOn;
    const ground = airport.groundFrequency
      ? Number(airport.groundFrequency).toFixed(3)
      : 'GND';
    const station = {
      tower: 'TWR COM 1',
      ground: 'GND COM 2',
      both: 'TWR + GND',
    };
    const frequencies = {
      tower: airport.frequency,
      ground,
      both: airport.frequency + ' + ' + ground,
    };
    $('radio-station').textContent = station[transmitOn];
    requiredElement('.frequency-box strong').textContent =
      frequencies[transmitOn];
    document.body.dataset.transmit = transmitOn;
    $('guide-station').textContent =
      airport.city.toUpperCase() +
      ' · ' +
      station[transmitOn] +
      ' · ' +
      frequencies[transmitOn];
  }
  selector.onchange = () => {
    const value = selector.value;
    if (
      !current()?.started ||
      host().view.controlMode !== 'combined' ||
      (value !== 'both' && value !== 'ground' && value !== 'tower')
    )
      return;
    if (pressed || txAllowed) {
      txAllowed = pressed = false;
      radio.abort('frequency_changed');
    }
    host().setTransmitOn(value);
    tune();
    refresh();
  };
  let muted = false,
    txAllowed = false,
    pressed = false,
    micMode = 'off',
    unseen = 0;
  let mode: RadioMode = 'full';
  let exhausted = false,
    serviceAvailable = true,
    availability = '',
    lastError = '';
  let stats = createRadioStats();
  const textOnly = () => mode === 'text' || exhausted || !serviceAvailable;
  const audibleRadio = () => !textOnly() && !muted;

  function audioButton(retry = false) {
    const b = $<HTMLButtonElement>('audio');
    b.disabled = textOnly();
    b.dataset.resume = retry ? 'true' : 'false';
    b.textContent = textOnly()
      ? 'Text only'
      : retry
        ? 'Resume audio'
        : muted
          ? 'Audio off'
          : 'Audio on';
    b.setAttribute('aria-pressed', String(audibleRadio() && !retry));
  }
  function radioControls() {
    const status = $('radio-availability');
    const message = exhausted
      ? 'Daily radio limit reached. Continue with click controls and text.'
      : mode === 'text'
        ? 'Text only. Use click controls.'
        : availability;
    status.textContent = message;
    status.hidden = !message;
    requiredElement('.radio-tag').textContent = textOnly()
      ? 'TEXT'
      : mode === 'pilot'
        ? 'PILOTS'
        : 'VOICE';
    $<HTMLButtonElement>('ptt').disabled =
      !current()?.started ||
      current()?.paused ||
      host().view.finished ||
      textOnly() ||
      !radio.supported;
    if (textOnly()) updateMicControl('idle');
    audioButton();
  }
  function showRadioTiming(t: ReadbackTiming) {
    stats.timing(t.totalMs);
    const val = (ms: number) => (ms / 1000).toFixed(2) + ' s';
    const timing = $('radio-timing');
    timing.textContent =
      'Last readback ' +
      val(t.totalMs) +
      ' · transcription ' +
      val(t.transcribeMs) +
      ' · after final ' +
      val(t.postFinalMs);
    timing.hidden = false;
  }
  function logRadioError(text: string) {
    if (!current()?.started || host().view.finished || lastError === text)
      return;
    lastError = text;
    log.show({ kind: 'radio-error', text, t: host().view.t });
  }
  const radio = createTowerRadio({
    onTiming: showRadioTiming,
    reception(id) {
      const shift = current();
      const plane = shift?.view.planes[id];
      if (!shift || !plane) return;
      const { airport } = shift.mission;
      const { camera, buildings } = sceneryFor(airport);
      const { x, z, height: y } = airport.view;
      return reception(camera ?? { x, y, z }, plane, buildings);
    },
    onMetric(name, value) {
      if (current()?.started) stats.add(name, value);
    },
    onVoiceSource(source, reason) {
      if (reason === 'radio_budget_exhausted') {
        exhausted = true;
        pressed = txAllowed = false;
        radio.disarm('radio_budget_exhausted');
        radioControls();
        logRadioError('Daily radio limit reached. Switched to text only.');
        return;
      }
      if (textOnly()) return;
      if (reason === 'audio_needs_tap') {
        if (!muted) {
          audioButton(true);
          logRadioError('Tap Resume audio to hear the radio.');
        }
        return;
      }
      audioButton();
      if (source !== 'unavailable') lastError = '';
      else if (reason === 'radio_busy')
        logRadioError('Radio busy. Showing text.');
      else if (reason !== 'missing_key' && reason !== 'status_unavailable')
        logRadioError('OpenAI radio unavailable (' + reason + ').');
    },
    onAvailability(available, capable, reason) {
      serviceAvailable = available;
      availability = !available
        ? 'OpenAI radio unavailable (' +
          reason +
          '). Click controls still work.'
        : capable
          ? ''
          : 'This browser does not support microphone recording.';
      radioControls();
    },
    onMicState(state) {
      micMode = state;
      updateMicControl('idle');
    },
    onStatus(state, detail) {
      updateMicControl(state);
      if (state === 'error' && detail) logRadioError(detail);
    },
    predictReadback: previewVoiceCue,
    onTranscription(value) {
      stats.transcription(value, host().view.t);
      if (value.state === 'failed') pressed = txAllowed = false;
    },
    onTranscript(tx) {
      const turn = stats.takeTurn();
      if (
        !txAllowed ||
        current()?.paused ||
        !current()?.started ||
        host().view.finished
      )
        return;
      txAllowed = false;
      stats.duringTurn(turn, () => transmit(tx));
    },
  });
  function updateMicControl(state: string) {
    const p = $<HTMLButtonElement>('ptt');
    const transmitting = state === 'listening';
    p.dataset.live = String(transmitting);
    const signal = $('radioSignal');
    signal.classList.toggle('tx', transmitting);
    if (signal.lastChild)
      signal.lastChild.textContent = transmitting ? ' TX' : ' RX';
    requiredElement('span', p).textContent = textOnly()
      ? 'Mic off'
      : transmitting
        ? 'Transmitting'
        : state === 'processing'
          ? 'Receiving'
          : micMode === 'armed'
            ? 'Hold to transmit'
            : micMode === 'arming'
              ? 'Enabling mic…'
              : 'Enable mic';
    requiredElement('kbd', p).hidden = micMode !== 'armed';
  }
  function previewVoiceCue(tx: string) {
    if (
      !audibleRadio() ||
      !txAllowed ||
      current()?.paused ||
      !current()?.started ||
      host().view.finished
    )
      return null;
    const e = host().preview(tx);
    return e ? readbackCue(host().view.mode, e) : null;
  }
  function playRadio(
    cue: RadioCue,
    e: ShiftEvent,
    measure = false,
    onInstruction?: RadioDeliveryOptions['onInstruction'],
  ) {
    const shift = host();
    const deliver = log.reserve(e);
    const { record: delivery, turn } = stats.delivery(
      {
        at: e.t ?? shift.view.t,
        id: e.id,
        frequency: e.frequency,
        kind: cue.dialogue ? 'dialogue' : (e.radio ?? e.kind),
      },
      !!cue.dialogue || measure || e.kind === 'reply',
    );
    if (
      (mode === 'pilot' &&
        (cue.station === 'tower' || cue.station === 'ground')) ||
      (muted && !cue.dialogue) ||
      textOnly() ||
      host().view.finished
    ) {
      delivery.state = 'text';
      delivery.reason = exhausted
        ? 'radio_budget_exhausted'
        : !serviceAvailable
          ? 'service_unavailable'
          : host().view.finished
            ? 'shift_finished'
            : mode === 'text'
              ? 'text_mode'
              : muted
                ? 'muted'
                : 'pilot_only_mode';
      return deliver(true);
    }
    radio.say(
      cue,
      (audible, replyText) => {
        if (current() !== shift || !current()?.started) return;
        if (!audible) {
          if (replyText) deliver(true, replyText);
          log.stop(e);
          return;
        }
        if (!audibleRadio() || current()?.paused) return;
        delivery.heard = true;
        deliver(false, replyText);
        log.speech(e, replyText);
      },
      {
        measure,
        onInstruction: onInstruction
          ? (instruction) =>
              stats.duringTurn(turn, () => onInstruction(instruction))
          : undefined,
        onTiming: (timing) => {
          delivery.timing = timing;
        },
        priority: radioPriority(cue),
        current: cue.dialogue
          ? () =>
              current() === shift &&
              shift.started &&
              !shift.paused &&
              !shift.view.finished
          : e.kind === 'request'
            ? () => shift.currentReport(e)
            : undefined,
        onState(state, reason) {
          delivery.state = state;
          delivery.reason =
            reason ??
            (state === 'completed' && cue.dialogue?.textOnly
              ? 'dialogue_text_only'
              : undefined);
          if (reason === 'instruction') return deliver.cancel();
          if (
            current() === shift &&
            current()?.started &&
            state !== 'generating'
          )
            deliver(
              reason !== 'stale_report' &&
                reason !== 'answered' &&
                reason !== 'superseded_by_go_around',
            );
        },
      },
    );
  }
  function stop() {
    if (!pressed) return;
    pressed = false;
    radio.stop(audibleRadio());
  }
  $('audio').onclick = () => {
    if (textOnly()) return;
    if (!muted && $('audio').dataset.resume === 'true') {
      radio.unlock();
      return;
    }
    muted = !muted;
    audioButton();
    if (audibleRadio()) radio.unlock();
    else radio.silence('muted');
  };
  document.addEventListener('visibilitychange', () => {
    if (
      !document.hidden &&
      current()?.started &&
      !current()?.paused &&
      !host().view.finished &&
      audibleRadio()
    )
      radio.unlock();
  });
  function start() {
    if (
      !current()?.started ||
      current()?.paused ||
      host().view.finished ||
      pressed ||
      textOnly() ||
      !radio.supported
    )
      return;
    if (audibleRadio()) radio.unlock();
    if (!radio.armed) {
      void radio.arm();
      return;
    }
    if (radio.start(audibleRadio(), host().view.mode)) {
      pressed = true;
      txAllowed = true;
    }
  }
  $<HTMLButtonElement>('ptt').onpointerdown = (e) => {
    e.preventDefault();
    if (e.button === 0) {
      $<HTMLButtonElement>('ptt').setPointerCapture(e.pointerId);
      start();
    }
  };
  $<HTMLButtonElement>('ptt').onpointerup = stop;
  $<HTMLButtonElement>('ptt').onpointercancel = () => {
    txAllowed = false;
    pressed = false;
    radio.abort('pointer_cancelled');
  };
  $<HTMLButtonElement>('ptt').onlostpointercapture = stop;
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && pressed) {
      e.preventDefault();
      stop();
    }
  });
  window.addEventListener('blur', () => {
    if (!pressed) return;
    txAllowed = false;
    pressed = false;
    radio.abort('window_blurred');
  });
  return {
    start,
    busy: () => pressed || txAllowed || radio.busy(),
    duckAmbient: () => pressed || log.speaking(),
    muted: () => muted,
    closeLog: () => log.toggleLog(false),
    setSpeed: radio.setSpeed,
    unlock() {
      if (
        $<HTMLSelectElement>('radio-mode').value !== 'text' &&
        serviceAvailable
      )
        radio.unlock();
    },
    activate() {
      tune();
      radio.resetShift();
      log.clear();
      unseen = 0;
      mode = $<HTMLSelectElement>('radio-mode').value as RadioMode;
      exhausted = pressed = muted = false;
      lastError = '';
      stats = createRadioStats();

      txAllowed = false;
      if (audibleRadio()) radio.unlock();
      radioControls();
    },
    reset() {
      radio.resetShift();
      unseen = 0;
      log.clear();
    },
    pause(v: boolean) {
      if (!v && audibleRadio()) radio.unlock();
      stats.pause(v);
      if (v) {
        txAllowed = false;
        pressed = false;
        radio.disarm('shift_paused');
        radio.silence('shift_paused');
      }
      radioControls();
    },
    voiceOutcome: (...args: Parameters<typeof stats.voiceOutcome>) =>
      stats.voiceOutcome(...args),
    controller(cue: RadioCue, id: string, text: string) {
      if (audibleRadio()) radio.unlock();
      playRadio(cue, {
        kind: 'tx',
        text: (cue.station === 'ground' ? 'GROUND' : 'TOWER') + ' · ' + text,
        frequency: cue.station === 'ground' ? 'ground' : 'tower',
        id,
        t: host().view.t,
      });
    },
    dialogue(
      id: string,
      dialogue: PilotDialogue,
      onInstruction: (instruction: string) => void,
    ) {
      const s = host().view;
      playRadio(
        {
          scenario: s.mode,
          id,
          dialogue: { ...dialogue, textOnly: !audibleRadio() },
        },
        {
          kind: 'reply',
          radio: 'dialogue',
          frequency: dialogue.situation.station ?? 'tower',
          id,
          t: s.t,
          text: '',
        },
        audibleRadio(),
        onInstruction,
      );
    },
    update() {
      const s = host().view;
      while (unseen < s.events.length) {
        const e = s.events[unseen++];
        if (e.radio) {
          if (s.controlMode === 'ground' && e.frequency !== 'ground') continue;
          playRadio(
            readbackCue(s.mode, e),
            e,
            e.kind === 'clearance' || e.kind === 'reply' || e.radio === 'again',
          );
        } else {
          log.show(e);
        }
      }
    },
    finish(root: HTMLElement) {
      stats.pause(true);
      pressed = txAllowed = false;
      radio.disarm('shift_finished');
      radio.silence('shift_finished');

      log.stop();
      radioDebrief(
        root,
        stats.summary(host().playerCommands),
        log.entries,
        log.renderLogEntry,
      );
    },
  };
}
