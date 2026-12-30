import { byId } from '../../ui/dom.ts';
// A fixed test packet. Run only on an explicit click in the signed-in game.
import { createTowerRadio } from '../../radio/realtime.ts';
import { session } from '../../session/registry.ts';
import { practice } from './scenarios/practice.scenario.ts';

const tower = session(practice.id);
const run = byId<HTMLButtonElement>('run'),
  status = byId('status'),
  rows = byId<HTMLTableSectionElement>('results');
let fixture: Blob,
  enabled = false,
  playing = false,
  number = 0;
const fmt = (ms: number) => (ms / 1000).toFixed(2) + ' s';
function finish(text: string) {
  status.textContent = text;
  playing = false;
  run.disabled = !enabled || !fixture;
}
function cue(text: string) {
  const state = tower.fresh(),
    c = tower.parse(text, state.planes);
  if (
    c.id !== 'SINGAPORE 32' ||
    c.action !== 'land' ||
    tower.command(state, c.id, c.action).error
  )
    return null;
  return { scenario: practice.id, id: c.id, radio: 'land', rwy: '28R' };
}
const radio = createTowerRadio({
  onAvailability(on) {
    enabled = on;
    finish(
      on
        ? 'Ready. Each run requests a fresh OpenAI readback.'
        : 'OpenAI radio is not enabled on this site.',
    );
  },
  onStatus(state, text) {
    if (state === 'error') finish(text ?? 'Radio error');
  },
  predictReadback: cue,
  onTranscript(text) {
    const c = cue(text);
    if (!c)
      return finish(
        'The test did not resolve the expected Singapore 32 clearance. Heard: ' +
          text,
      );
    status.textContent =
      'Recognized Singapore 32 and runway 28R. Waiting for pilot audio…';
    radio.say(c, undefined, { measure: true });
  },
  onVoiceSource(source, reason) {
    if (playing && source === 'unavailable')
      finish('Pilot audio unavailable (' + reason + ').');
  },
  onTiming(t) {
    const tr = rows.insertRow();
    for (const val of [
      String(++number),
      fmt(t.totalMs),
      fmt(t.transcribeMs),
      fmt(t.postFinalMs),
    ])
      tr.insertCell().textContent = val;
    if (rows.rows.length > 6) rows.deleteRow(0);
    finish('Readback started after ' + fmt(t.totalMs) + '.');
  },
});
fetch('/radio-check.webm')
  .then((r) => {
    if (!r.ok) throw new Error();
    return r.arrayBuffer();
  })
  .then((bytes) => {
    fixture = new Blob([bytes], { type: 'audio/webm' });
    if (enabled && !playing) run.disabled = false;
  })
  .catch(() => finish('Could not load the test recording.'));
run.onclick = () => {
  if (playing || !fixture) return;
  run.disabled = playing = true;
  status.textContent = 'Sending the prerecorded clearance…';
  radio.unlock();
  if (!radio.checkRecording(fixture, practice.id))
    finish('Could not start the radio check.');
};
