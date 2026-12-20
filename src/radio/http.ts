export function numericUsage(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, amount]) =>
        typeof amount === 'number' && Number.isFinite(amount) && amount >= 0,
    ),
  );
}

export function responseUsage(headers: Headers) {
  try {
    return numericUsage(JSON.parse(headers.get('X-Radio-Usage') ?? 'null'));
  } catch {
    return {};
  }
}

export async function radioFailure(r: Response) {
  const v = await r.json().catch(() => null);
  const code = v?.code;
  return typeof code === 'string' && /^[a-z0-9_]{1,60}$/.test(code)
    ? code
    : 'http_' + r.status;
}
