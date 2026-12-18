const digits = 'zero one two three four five six seven eight nine'.split(' ');
const suffix = { L: 'left', R: 'right', C: 'center' };
export function spokenRunway(rwy: string) {
  return [digits[rwy[0]], digits[rwy[1]], suffix[rwy[2]]]
    .filter(Boolean)
    .join(' ');
}
export function runwayAliases(rwy: string) {
  const [a, b, side] = rwy;
  const words = spokenRunway(rwy).replace(/^zero /, 'oh ');
  const grouped = ['', 'ten', 'twenty', 'thirty'][Number(a)];
  return [
    rwy,
    a + b + ' ' + (suffix[side] ?? ''),
    a + b + ' ' + (side ?? ''),
    spokenRunway(rwy),
    words,
    ...(Number(a) >= 2
      ? [grouped + ' ' + digits[b] + (side ? ' ' + suffix[side] : '')]
      : []),
  ].map((s) => s.trim());
}
