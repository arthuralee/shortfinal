import { append, byId as $ } from './dom.ts';
import type { ShiftHost } from '../session/shift-host.ts';

import { createTranscript } from '../radio/scheduling/transcript.ts';
import type { ShiftEvent } from '../simulation/types.ts';
import {
  downloadShiftLog,
  logMessage,
  type RadioDiagnostics,
} from './shift-log.ts';
import { clock } from './hud.ts';

export function createRadioLog(
  host: () => ShiftHost,
  diagnostics: () => RadioDiagnostics,
) {
  let captionTimer: ReturnType<typeof setTimeout> | number = 0,
    spokenCaption: ShiftEvent | null = null;
  let transcript = createTranscript(present);
  function hideCaption() {
    clearTimeout(captionTimer);
    spokenCaption = null;
    $('caption').hidden = true;
  }
  function showCaption(source: string, text: string, alert = false) {
    clearTimeout(captionTimer);
    const c = $('caption');
    c.hidden = false;
    c.classList.toggle('alert', alert);
    $('caption-source').textContent = source;
    $('caption-line').textContent = text;
  }
  function showNotice(e: ShiftEvent) {
    const alert = e.kind === 'alert';
    if (!host().started || spokenCaption || (!alert && e.kind !== 'advisory'))
      return;
    showCaption(alert ? 'TOWER ALERT' : 'SIM', e.text, alert);
    captionTimer = setTimeout(
      hideCaption,
      Math.max(3800, Math.min(7800, e.text.length * 61)),
    );
  }
  function toggleLog(force?: boolean) {
    const l = $('communications'),
      open = force ?? l.hidden;
    l.hidden = !open;
    $('log-toggle').setAttribute('aria-expanded', String(open));
    if (open) $('log').scrollTop = $('log').scrollHeight;
  }
  function sourceName(e: ShiftEvent, source: string) {
    if (host().view.controlMode !== 'combined' || !e.radio) return source;
    return (e.frequency === 'ground' ? 'GND' : 'TWR') + ' · ' + source;
  }
  function renderLogEntry(e: ShiftEvent, l: HTMLElement) {
    const row = append(l, 'div', 'logrow ' + e.kind);
    append(row, 'time', '', clock(e.t));
    const msg = append(row, 'span', 'log-message');
    const { speaker, text } = logMessage(host(), e);
    append(msg, 'strong', 'log-speaker', sourceName(e, speaker));
    msg.append(document.createTextNode(' · ' + text));
  }
  function radioCaption(e: ShiftEvent) {
    showCaption(
      e.radio
        ? sourceName(
            e,
            host().mission.fleet[e.id ?? '']?.callsign ?? e.id ?? 'Pilot',
          )
        : e.frequency === 'ground'
          ? 'GROUND'
          : 'TOWER',
      e.radio ? e.text : e.text.replace(/^(?:TOWER|GROUND) · /, ''),
    );
  }
  function present(e: ShiftEvent, fallback: boolean) {
    const l = $('log');
    const atEnd = l.scrollHeight - l.scrollTop - l.clientHeight < 2;
    renderLogEntry(e, l);
    if (l.children.length > 65) l.firstElementChild?.remove();
    if (atEnd) l.scrollTop = l.scrollHeight;
    if (
      fallback &&
      e.kind !== 'radio-error' &&
      host().started &&
      !host().paused &&
      !host().view.finished &&
      !spokenCaption &&
      ($('caption').hidden || !$('caption').classList.contains('alert'))
    ) {
      radioCaption(e);
      captionTimer = setTimeout(
        hideCaption,
        Math.max(3800, Math.min(7800, e.text.length * 61)),
      );
    }
  }
  const download = (event: MouseEvent) => {
    downloadShiftLog(host(), transcript.entries, diagnostics());
    if (event.detail && event.currentTarget instanceof HTMLElement)
      event.currentTarget.blur();
  };
  $('log-download').onclick = download;
  $('debrief-download').onclick = download;
  $('log-toggle').onclick = (e) => {
    toggleLog();
    if (e.detail) $('log-toggle').blur();
  };

  return {
    speaking: () => !!spokenCaption,
    clear() {
      hideCaption();
      transcript = createTranscript(present);
      $('log').replaceChildren();
      $('radio-timing').hidden = true;
      toggleLog(false);
    },
    reserve: (event: ShiftEvent) => transcript.reserve(event),
    get entries() {
      return transcript.entries;
    },
    show(event: ShiftEvent) {
      transcript.log(event);
      showNotice(event);
    },
    speech(event: ShiftEvent, replyText?: string) {
      spokenCaption = event;
      radioCaption(replyText ? { ...event, text: replyText } : event);
    },
    stop(event?: ShiftEvent) {
      if (!event || spokenCaption === event) hideCaption();
    },
    renderLogEntry,
    toggleLog,
  };
}
