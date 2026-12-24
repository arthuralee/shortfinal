// The same bounded, header-safe snapshot travels over WebSocket and upload.
// If a frequency outgrows the budget, avoid favoring a subset of flights.
const maxRosterLength = 6144;
const maxFlights = 128;

export function encodeRoster(ids: readonly string[]) {
  if (ids.length > maxFlights) return encodeURIComponent('[]');
  const roster = encodeURIComponent(JSON.stringify(ids));
  return roster.length <= maxRosterLength ? roster : encodeURIComponent('[]');
}

export function decodeRoster(value: unknown): string[] | null {
  if (typeof value !== 'string' || value.length > maxRosterLength) return null;
  try {
    const ids = JSON.parse(decodeURIComponent(value));
    if (
      Array.isArray(ids) &&
      ids.length <= maxFlights &&
      ids.every((id) => typeof id === 'string')
    )
      return ids;
  } catch {}
  return null;
}
