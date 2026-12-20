import type { createRadioStats } from '../radio/scheduling/stats.ts';
import type { ShiftEvent } from '../simulation/types.ts';
import { append } from './dom.ts';

export function radioDebrief(
  root: HTMLElement,
  stats: ReturnType<ReturnType<typeof createRadioStats>['summary']>,
  entries: ShiftEvent[],
  render: (row: ShiftEvent, parent: HTMLElement) => void,
) {
  const {
    count,
    commands,
    hours,
    attempts,
    missing,
    estimate,
    hourly,
    samples,
    p50,
    p95,
  } = stats;
  const statsPanel = append(root, 'details');
  statsPanel.id = 'radio-stats';
  append(statsPanel, 'summary', '', 'Radio diagnostics');
  const list = append(statsPanel, 'dl');
  function row(label: string, value: string) {
    append(list, 'dt', '', label);
    append(list, 'dd', '', value);
  }
  const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s';
  const usd = (cost: number | null) =>
    cost === null ? 'Unavailable' : '$' + cost.toFixed(4);
  const counts = (...names: string[]) => names.map(count).join(' / ');
  row('Active time', (hours * 60).toFixed(1) + ' min');
  row('Accepted commands', String(commands));
  row(
    'Speech / transcription / dialogue attempts',
    counts('synthesis', 'transcription', 'dialogue'),
  );
  row('Reported provider failures', counts('failures'));
  if (missing) row('Requests without a response', String(missing));
  row(
    'Mic / speech duration',
    [count('micSeconds'), count('speechSeconds')]
      .map((n) => n.toFixed(1) + ' s')
      .join(' / '),
  );
  row(
    'Local hits / in-flight matches',
    counts('readback_cache_hit', 'readback_inflight_hit'),
  );
  row(
    'Predictions / paid / used / discarded',
    counts(
      'prediction_attempt',
      'prediction_paid',
      'prediction_used',
      'prediction_discarded',
    ),
  );
  row('Estimated prediction time saved', seconds(count('prediction_saved_ms')));
  row(
    'Expired / dropped / interrupted',
    counts('radio_expired', 'radio_dropped', 'radio_interrupted'),
  );
  row(
    'Key-up to playback · P50 / P95',
    samples
      ? seconds(p50) + ' / ' + seconds(p95) + ' (' + samples + ')'
      : 'No samples',
  );
  row(
    'Estimated cost · shift / active hour',
    usd(estimate) + ' / ' + usd(hourly),
  );
  if (attempts || missing)
    append(
      statsPanel,
      'p',
      '',
      'Based on received usage reports. Interrupted requests may be missing. Estimates require rates and complete usage.',
    );
  const history = append(root, 'details');
  history.id = 'radio-history';
  append(
    history,
    'summary',
    '',
    'Shift transcript · ' + entries.length + ' entries',
  );
  const log = append(history, 'div');
  log.tabIndex = 0;
  history.ontoggle = () => {
    if (history.open && !log.childElementCount)
      for (const e of entries) render(e, log);
  };
}
