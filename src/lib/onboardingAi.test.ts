import { describe, expect, it } from 'vitest';
import { tidyProgramme, tidyTimetable, type ProgrammeCtx } from './onboardingAi';

describe('tidyTimetable', () => {
  it('répare les heures, écarte les créneaux impossibles et réunit les classes du même nom', () => {
    const out = tidyTimetable({
      classes: [
        { name: '6e A', level: '6e', students: 28, sharedWith: null, slots: [{ weekday: 3, start: '8h', end: '10h', place: 'Gymnase' }] },
        { name: '6e  a', level: '6e', students: null, sharedWith: null, slots: [{ weekday: 1, start: '14:00', end: '15:00', place: null }] },
        { name: '5e B', level: null, students: 300, sharedWith: '', slots: [{ weekday: 7, start: '10:00', end: '11:00' }, { weekday: 2, start: '11:00', end: '10:00' }] },
        { name: '', slots: [] },
      ],
      notes: ['Semaine A / B', ''],
    });
    expect(out.classes).toHaveLength(2);
    expect(out.classes[0].slots).toEqual([
      { weekday: 1, start: '14:00', end: '15:00', place: '' },
      { weekday: 3, start: '08:00', end: '10:00', place: 'Gymnase' },
    ]);
    expect(out.classes[0].students).toBe(28);
    expect(out.classes[1]).toMatchObject({ name: '5e B', level: '', students: null, slots: [] });
    expect(out.notes).toEqual(['Semaine A / B']);
  });
});

describe('tidyProgramme', () => {
  const ctx: ProgrammeCtx = {
    year: { start: '2026-09-01', end: '2027-07-03', holidays: [] },
    classes: [{ name: '6e A', level: '6e', slots: [] }],
    activities: [{ id: 'badminton', name: 'Badminton' }],
  };
  it('garde les classes et activités connues, borne les dates à l’année', () => {
    const out = tidyProgramme(
      {
        cycles: [
          { className: '6E a', activityId: 'badminton', title: '', startDate: '2026-08-20', endDate: '2026-10-16', weekdays: [3, 3, 9] },
          { className: '6e A', activityId: 'inconnue', title: 'Escalade', startDate: '2027-05-01', endDate: '2027-09-01', weekdays: [] },
          { className: '4e C', activityId: 'badminton', title: 'Badminton', startDate: '2026-09-01', endDate: '2026-10-01', weekdays: [] },
          { className: '6e A', activityId: null, title: 'X', startDate: '2026-12-01', endDate: '2026-11-01', weekdays: [] },
          { className: '6e A', activityId: null, title: 'X', startDate: 'septembre', endDate: '2026-11-01', weekdays: [] },
        ],
        notes: [],
      },
      ctx,
    );
    expect(out.cycles).toEqual([
      { className: '6e A', activityId: 'badminton', title: 'Badminton', startDate: '2026-09-01', endDate: '2026-10-16', weekdays: [3] },
      { className: '6e A', activityId: null, title: 'Escalade', startDate: '2027-05-01', endDate: '2027-07-03', weekdays: [] },
    ]);
  });
});
