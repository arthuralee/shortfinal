import { flightSample } from '../../flight-sample.ts';
import type { Weather } from '../../environment/conditions.ts';
import type { PilotPhrase } from './pilot-radio.ts';

export type Phrasing =
  'brief' | 'friendly' | 'alternate' | 'namedVisual' | 'final';

export const prefersBriefCalls = (id: string) =>
  flightSample(id, 'brevity') > 0.75;

export const briefRunway = (spoken: string) => spoken.replace(/^zero /, '');

// Authored variants of the reviewed calls. Keep the operational clause and
// every identifier intact. Compound instructions always use the full form.
const forms: Record<
  string,
  Partial<Record<Phrasing, PilotPhrase['template']>>
> = {
  visual: {
    final: (c, r, station) => station + ', ' + c + ', final runway ' + r + '.',
    brief: (c, r) => 'Tower, ' + c + ', visual ' + r + '.',
    alternate: (c, r, station) =>
      station + ', ' + c + ', visual for ' + r + '.',
    friendly: (c, r, station) =>
      'Good day ' + station + ', ' + c + ', visual for ' + r + '.',
  },
  departureCheckIn: {
    brief: (c, r) => 'Tower, ' + c + ', holding short ' + r + '.',
    friendly: (c, r, station) =>
      'Good day ' + station + ', ' + c + ', holding short of runway ' + r + '.',
  },
  land: {
    brief: (c, r) => 'Cleared to land ' + r + ', ' + c + '.',
    alternate: (c, r) => 'Cleared to land runway ' + r + ', ' + c + '.',
  },
  takeoff: {
    alternate: (c, r) =>
      'Cleared for takeoff runway ' + briefRunway(r) + ', ' + c + '.',
  },
  lineup: {
    alternate: (c, r) =>
      'Runway ' + briefRunway(r) + ', line up and wait, ' + c + '.',
  },
  ground: {
    friendly: (c) => 'Over to ground, ' + c + ', thanks.',
    brief: (c) => 'Ground, ' + c + '.',
  },
  departure: {
    friendly: (c) => 'Switch to departure, ' + c + ', good day.',
    brief: (c) => 'Over to departure, ' + c + '.',
  },
};

export function variantTemplate(
  key: string,
  variant: Phrasing,
  approach?: string,
): PilotPhrase['template'] | undefined {
  if (key === 'visual' && variant === 'namedVisual' && approach)
    return (c, r, station) =>
      `${station}, ${c}, on the ${approach} Visual, runway ${r}.`;
  return forms[key]?.[variant];
}

export function choosePhrasing(
  id: string,
  key: string,
  busy: boolean,
  visualApproach?: string,
  weather: Weather = 'fair',
): Phrasing | undefined {
  if (key === 'visual') {
    // No ceiling or sector visibility is modeled. Avoid claiming a visual
    // approach in either reduced-visibility preset.
    if (weather !== 'fair') return 'final';
    if (visualApproach && flightSample(id, 'visualApproach') < 0.5)
      return 'namedVisual';
  }
  const options = forms[key];
  if (!options) return;
  if (options.brief && (prefersBriefCalls(id) || (busy && key !== 'land')))
    return 'brief';
  if (options.friendly && !busy && flightSample(id, 'greetings') < 0.18)
    return 'friendly';
  if (options.alternate && flightSample(id, key) < 0.42) return 'alternate';
}
