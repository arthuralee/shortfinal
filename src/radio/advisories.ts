export const maxAdvisories = 8;

export function validAdvisories(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > maxAdvisories) return false;
  let length = 0;
  for (const span of value) {
    if (
      typeof span !== 'string' ||
      !span ||
      span !== span.trim() ||
      /[\x00-\x1f\x7f]/.test(span)
    )
      return false;
    length += span.length;
  }
  return length <= 600;
}
