import type { ShiftHost } from '../session/shift-host.ts';
import { evaluate, movementTarget } from '../simulation/evaluation.ts';
import { append, byId } from './dom.ts';

const preference = 'short-final.scoring';
const toggle = () => byId<HTMLInputElement>('scoring');
export function scoringPreference() {
  const input = toggle();
  let flights: number | undefined;
  function explain() {
    const help = byId('scoring-guide');
    help.hidden = !input.checked;
    const goal = flights
      ? 'Three stars for ' +
        movementTarget(flights) +
        ' safe movements with no close passes.'
      : 'Continuous sessions have no target or star rating.';
    help.textContent =
      goal +
      ' +100 per movement, −25 per runway conflict, −150 per close pass. Loss of separation ends the session with zero points.';
  }
  try {
    input.checked = localStorage.getItem(preference) === 'on';
  } catch {}
  input.onchange = () => {
    try {
      localStorage.setItem(preference, input.checked ? 'on' : 'off');
    } catch {}
    explain();
  };
  return (count?: number) => {
    flights = count;
    explain();
  };
}
export function updateScore(host: ShiftHost) {
  const badge = byId('score-progress');
  badge.hidden = !toggle().checked;
  if (badge.hidden) return;
  const s = host.view;
  const { points, target } = evaluate(s);
  badge.textContent =
    (s.continuous ? '· ' : '· GOAL ' + target + ' · ') + points + ' PTS';
}
function personalBest(host: ShiftHost, points: number) {
  const { mode, controlMode } = host.view;
  const key = ['short-final.best.v1', mode, controlMode ?? 'tower'].join('.');
  try {
    const best = Number(localStorage.getItem(key)) || 0;
    if (points > best) {
      localStorage.setItem(key, String(points));
      return 'New personal best';
    }
    if (best > 0) return 'Personal best ' + best;
  } catch {}
}
export function evaluationSummary(root: HTMLElement, host: ShiftHost) {
  const s = host.view;
  const { arrivals, departures, nearMisses } = s.evaluation;
  append(
    root,
    'p',
    '',
    s.moved +
      (s.moved === 1 ? ' movement completed · ' : ' movements completed · ') +
      s.conflicts +
      ' conflicts',
  );
  const outbound =
    s.controlMode === 'ground' ? 'outbound transfers' : 'departures';
  append(
    root,
    'p',
    'movement-detail',
    arrivals +
      ' arrivals · ' +
      departures +
      ' ' +
      outbound +
      ' · ' +
      nearMisses +
      ' close passes',
  );
  if (!toggle().checked) return;
  const { unscoredPasses, unscoredConflicts } = s.evaluation;
  if (unscoredPasses || unscoredConflicts)
    append(
      root,
      'p',
      'movement-detail',
      'Excluded from scoring outside your control · ' +
        unscoredConflicts +
        ' conflicts · ' +
        unscoredPasses +
        ' close passes',
    );
  const { stars, points, target } = evaluate(s);
  const best =
    stars !== undefined && !s.separationFailure
      ? personalBest(host, points)
      : undefined;
  const rating = append(root, 'div', 'rating');
  if (stars !== undefined) {
    const icons = append(
      rating,
      'span',
      'stars',
      '★'.repeat(stars) + '☆'.repeat(3 - stars),
    );
    icons.setAttribute('aria-label', stars + ' out of 3 stars');
  }
  append(rating, 'strong', '', points + ' points');
  if (best) append(rating, 'span', '', best);
  if (stars === undefined && !s.continuous)
    append(root, 'p', '', 'Session ended early. No rating recorded.');
  if (stars !== undefined && stars < 3 && !s.separationFailure)
    append(
      root,
      'p',
      '',
      nearMisses > unscoredPasses
        ? 'Keep clear of close passes to earn all three stars.'
        : 'Complete ' +
            target +
            ' movements without a close pass for three stars.',
    );
}
