import { describe, expect, it } from 'vitest';
import { availableMinutes, venueOf, venueTime } from './venues';
import { defaultSettings } from './defaults';
import { normalizeData } from '../store/model';

const settings = {
  ...defaultSettings(),
  venues: [
    { id: 'picherettes', name: 'Gymnase', travelMinutes: 25, lockerMinutes: 5 },
    { id: 'college', name: 'Collège', travelMinutes: 0, lockerMinutes: 5 },
    { id: 'stade-burcq', name: 'Stade', travelMinutes: 10, lockerMinutes: 5 },
    { id: 'piscine', name: 'Piscine', travelMinutes: null, lockerMinutes: null },
    { id: 'jardin-ile', name: 'Jardin', travelMinutes: 5, lockerMinutes: 5 },
  ],
};
const venue = (id: string) => venueOf(settings, { venueId: id });

describe('lieux de séance', () => {
  it('propose les lieux de l\'enseignant', () => {
    expect(venueTime(venue('picherettes')).total).toBe(60);
    expect(venueTime(venue('stade-burcq')).total).toBe(30);
    expect(venueTime(venue('jardin-ile')).total).toBe(20);
    expect(venueTime(venue('college')).total).toBe(10);
    expect(venueTime(venue('piscine')).total).toBe(0);
  });

  it('place le trajet et le vestiaire avant et après la séance', () => {
    const steps = (id: string) => {
      const { before, after } = venueTime(venue(id));
      return [...before, ...after].map((s) => `${s.label} ${s.minutes}`);
    };
    expect(steps('picherettes')).toEqual(['Trajet aller 25', 'Vestiaire 5', 'Vestiaire 5', 'Trajet retour 25']);
    expect(steps('college')).toEqual(['Vestiaire 5', 'Vestiaire 5']);
    expect(steps('piscine')).toEqual([]);
  });

  it('retire le trajet et le vestiaire du créneau', () => {
    const lesson = { start: '10:00', end: '12:00' };
    expect(availableMinutes(lesson, undefined)).toBe(120);
    expect(availableMinutes(lesson, venue('picherettes'))).toBe(60);
    expect(availableMinutes({ start: '10:00', end: '10:30' }, venue('picherettes'))).toBe(0);
  });

  it('ignore un lieu supprimé et complète les anciennes données', () => {
    expect(venueOf(settings, { venueId: 'disparu' })).toBeUndefined();
    const data = normalizeData({ settings: { teacher: 'x', updatedAt: 5 }, lessons: { a: { title: 'S' } } });
    expect(data.settings.venues).toEqual([]);
    expect(data.lessons.a.venueId).toBeNull();
  });
});

describe('lieu du créneau', () => {
  const klass = { slots: [{ id: 's', weekday: 1, start: '13:55', end: '14:50', place: '', venueId: 'picherettes' }] };
  it('donne à la séance le lieu de son créneau, sauf si elle a le sien', () => {
    expect(venueOf(settings, { venueId: null, date: '2026-11-16', start: '13:55' }, klass)?.id).toBe('picherettes');
    expect(venueOf(settings, { venueId: 'college', date: '2026-11-16', start: '13:55' }, klass)?.id).toBe('college');
    expect(venueOf(settings, { venueId: null, date: '2026-11-17', start: '13:55' }, klass)).toBeUndefined();
  });
});

describe('lieu du cycle', () => {
  const klass = { slots: [{ id: 's', weekday: 1, start: '13:55', end: '14:50', place: '', venueId: 'college' }] };
  it('passe avant le créneau, après le lieu choisi sur la séance', () => {
    const at = { date: '2026-11-16', start: '13:55' };
    expect(venueOf(settings, { venueId: null, ...at }, klass, { venueId: 'jardin-ile' })?.id).toBe('jardin-ile');
    expect(venueOf(settings, { venueId: 'picherettes', ...at }, klass, { venueId: 'jardin-ile' })?.id).toBe('picherettes');
    expect(venueOf(settings, { venueId: null, ...at }, klass, { venueId: null })?.id).toBe('college');
  });
});
