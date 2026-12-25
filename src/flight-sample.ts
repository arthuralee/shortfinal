export function flightSample(id: string, trait: string) {
  let seed = 2166136261;
  for (const char of id + '/' + trait)
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return (seed >>> 0) / 4294967296;
}
