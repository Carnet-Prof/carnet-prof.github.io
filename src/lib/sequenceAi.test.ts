import { describe, expect, it } from 'vitest';
import { tidyLessonDetail, tidyPlan } from './sequenceAi';

const ctx = { className: '6e A', level: '6e', students: 26, activities: [{ id: 'badminton', name: 'Badminton' }] };

describe('séquence lue dans un document', () => {
  it('garde le plan tel quel, sans inventer, et refuse une activité inconnue', () => {
    const p = tidyPlan(
      {
        title: ' Badminton ',
        activityId: 'tennis',
        objectives: 'Jouer loin',
        competences: '',
        evaluation: null,
        cycleNotes: '',
        lessons: [{ title: '', objective: 'Servir long', detailed: false }, { title: 'Séance 2 — Dégager', objective: '', detailed: true }],
        notes: ['Page 3 floue', ''],
      },
      ctx,
    );
    expect(p.title).toBe('Badminton');
    expect(p.activityId).toBeNull();
    expect(p.evaluation).toBe('');
    expect(p.lessons).toEqual([
      { title: 'Séance 1', objective: 'Servir long', detailed: false },
      { title: 'Séance 2 — Dégager', objective: '', detailed: true },
    ]);
    expect(p.notes).toEqual(['Page 3 floue']);
  });

  it('nettoie les blocs : type inconnu, durée impossible, bloc vide', () => {
    const d = tidyLessonDetail({
      materials: '- 12 volants',
      safety: 7,
      blocks: [
        { kind: 'situation', title: 'Montante-descendante', minutes: 20, text: '**But :** gagner', materials: '' },
        { kind: 'bizarre', title: 'Étirements', minutes: 900, text: '', materials: '' },
        { kind: 'game', title: '', minutes: 10, text: '', materials: '' },
      ],
    });
    expect(d.safety).toBe('');
    expect(d.blocks).toEqual([
      { kind: 'situation', title: 'Montante-descendante', minutes: 20, text: '**But :** gagner', materials: '' },
      { kind: 'free', title: 'Étirements', minutes: null, text: '', materials: '' },
    ]);
  });
});
