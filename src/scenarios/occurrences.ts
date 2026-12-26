// Keep one immutable day of route and radio data. Only the occurrence prefix
// belongs to the scheduler. The remainder is an opaque content ID.
export const occurrenceId = (id: string, day = 0) => `D${day}_${id}`;
export const changeDay = (key: string, day: number) =>
  occurrenceId(key.slice(3), day);
export const occurrenceDay = (key: string) =>
  Number(key.slice(1, key.indexOf('_')));
function template(id: string) {
  if (typeof id !== 'string') return '';
  return id.replace(/^D-?[1-9]\d{0,9}_/, 'D0_');
}
class DailyMap<T> extends Map<string, T> {
  override get(key: string) {
    return super.get(template(key));
  }
  override has(key: string) {
    return super.has(template(key));
  }
}
export function occurrenceMap<T>(items: ReadonlyMap<string, T>) {
  const result = new DailyMap<T>();
  for (const [id, item] of items) result.set(occurrenceId(id), item);
  return result;
}
export function occurrenceFleet<T>(fleet: Record<string, T>) {
  const records: Record<string, T> = Object.create(null);
  for (const [id, value] of Object.entries(fleet))
    records[occurrenceId(id)] = value;
  return new Proxy(records, {
    getOwnPropertyDescriptor(target, id) {
      return typeof id === 'string'
        ? Object.getOwnPropertyDescriptor(target, template(id))
        : undefined;
    },
    get(target, id) {
      return typeof id === 'string' ? target[template(id)] : undefined;
    },
  });
}
