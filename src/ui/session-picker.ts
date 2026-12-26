import type { Timetable } from '../content/menu.ts';
import { byId } from './dom.ts';
import { scheduleTime } from '../scenarios/window.ts';
export function sessionPicker() {
  const select = byId<HTMLSelectElement>('session-type');
  const group = byId<HTMLOptGroupElement>('assignments');
  const custom = byId('schedule-controls');
  return {
    select,
    populate(schedule: Timetable) {
      const previous = select.value;
      const assignments = schedule.assignments ?? [];
      group.replaceChildren(
        ...assignments.map(
          (a) =>
            new Option(
              scheduleTime(a.start) + ' · ' + a.title,
              'assignment-' + a.id,
            ),
        ),
      );
      group.hidden = !assignments.length;
      select.value = previous;
      if (select.selectedIndex < 0) select.value = 'timed';
    },
    assignment(schedule: Timetable) {
      const choice = schedule.assignments?.find(
        (a) => select.value === 'assignment-' + a.id,
      );
      custom.hidden = !!choice;
      return choice;
    },
  };
}
